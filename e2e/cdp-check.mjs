// RE:START のブラウザ確認（Chrome DevTools Protocol を直接使う。依存パッケージなし）
// 通常は `npm run test:e2e`（e2e/run-e2e.sh）から実行する。
// usage: node e2e/cdp-check.mjs <appBase> <debugBase> <shotsDir>
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const [BASE, DEBUG, SHOTS] = process.argv.slice(2);
mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (id, pass, detail) => {
  results.push({ id, pass, detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${detail}`);
};

const STORAGE_PATCH = `(() => {
  const realGet = Storage.prototype.getItem, realSet = Storage.prototype.setItem;
  Storage.prototype.getItem = function (...a) { if (window.__failGet) throw new DOMException("blocked", "SecurityError"); return realGet.apply(this, a); };
  Storage.prototype.setItem = function (...a) {
    if (window.__failSet) throw new DOMException("quota", "QuotaExceededError");
    // __failSetCalls = [2] で「設定後2回目の setItem だけ失敗」（バックアップの巻き戻しの確認用）
    if (window.__failSetCalls) { window.__setCount = (window.__setCount || 0) + 1; if (window.__failSetCalls.includes(window.__setCount)) throw new DOMException("quota", "QuotaExceededError"); }
    return realSet.apply(this, a);
  };
  const realRemove = Storage.prototype.removeItem;
  Storage.prototype.removeItem = function (...a) { if (window.__failRemove) throw new DOMException("blocked", "SecurityError"); return realRemove.apply(this, a); };
  window.__raw = () => realGet.call(localStorage, "restart:v1");
  window.__write = (v) => realSet.call(localStorage, "restart:v1", v);
  window.__rawKey = (k) => realGet.call(localStorage, k);
  window.__writeKey = (k, v) => realSet.call(localStorage, k, v);
})();`;

const CLOCK_PATCH = `(() => {
  const RealDate = Date; window.__clockOffset = 0; window.__RealDate = RealDate;
  class TestDate extends RealDate {
    constructor(...a) { if (a.length === 0) super(RealDate.now() + window.__clockOffset); else super(...a); }
    static now() { return RealDate.now() + window.__clockOffset; }
  }
  globalThis.Date = TestDate;
})();`;

const OBSERVE_PATCH = `(() => {
  window.__appReadyAt = null; window.__sawSetup = false; window.__sawLoading = false;
  new MutationObserver(() => {
    if (document.getElementById("habit-name")) window.__sawSetup = true;
    if (document.body && document.body.textContent.includes("読み込み中…")) window.__sawLoading = true;
    if (window.__appReadyAt === null && (document.getElementById("setup-heading") || document.getElementById("today-heading"))) window.__appReadyAt = performance.now();
  }).observe(document, { childList: true, subtree: true, characterData: true });
})();`;

class Page {
  static async open(initScripts = []) {
    const info = await (await fetch(`${DEBUG}/json/new?about:blank`, { method: "PUT" })).json();
    const page = new Page(info);
    await page.connect();
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    for (const source of [STORAGE_PATCH, ...initScripts]) {
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
    }
    await page.viewport(390);
    return page;
  }
  constructor(info) {
    this.info = info;
    this.seq = 0;
    this.pending = new Map();
    this.waiters = [];
  }
  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.info.webSocketDebuggerUrl);
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
      this.ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message));
          else res(msg.result);
        } else if (msg.method) {
          this.waiters = this.waiters.filter((w) => {
            if (w.method !== msg.method) return true;
            w.resolve(msg.params);
            return false;
          });
        }
      };
    });
  }
  send(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
  once(method, timeout = 20000) {
    return new Promise((resolve, reject) => {
      this.waiters.push({ method, resolve });
      setTimeout(() => reject(new Error(`timeout ${method}`)), timeout);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async goto(url = BASE) {
    const loaded = this.once("Page.loadEventFired");
    await this.send("Page.navigate", { url });
    await loaded;
  }
  async waitFor(expression, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      try {
        if (await this.eval(expression)) return true;
      } catch {}
      await sleep(50);
    }
    return false;
  }
  waitText(text, timeout) {
    return this.waitFor(`document.body.innerText.includes(${JSON.stringify(text)})`, timeout);
  }
  text() {
    return this.eval("document.body.innerText");
  }
  raw() {
    return this.eval("window.__raw()");
  }
  async viewport(width, height = 800) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  }
  click(label) {
    return this.eval(`(() => {
      const b = [...document.querySelectorAll("button")].find((b) => b.textContent.includes(${JSON.stringify(label)}));
      if (!b) throw new Error("button not found: " + ${JSON.stringify(label)});
      b.click(); return true; })()`);
  }
  async type(value) {
    await this.eval(`(() => { const el = document.getElementById("habit-name"); el.focus(); el.select(); return true; })()`);
    if (value === "") {
      for (const type of ["keyDown", "keyUp"]) {
        await this.send("Input.dispatchKeyEvent", { type, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
      }
    } else {
      await this.send("Input.insertText", { text: value });
    }
    await sleep(50);
  }
  async key(key, code, keyCode) {
    const text = key === "Enter" ? "\r" : key === " " ? " " : undefined;
    for (const type of ["keyDown", "keyUp"]) {
      await this.send("Input.dispatchKeyEvent", {
        type,
        key,
        code,
        windowsVirtualKeyCode: keyCode,
        nativeVirtualKeyCode: keyCode,
        ...(type === "keyDown" && text ? { text } : {}),
      });
    }
    await sleep(50);
  }
  /** ファイル選択欄に、ディスク上の実際のファイルを設定する（change イベントが発生する） */
  async setFile(selector, path) {
    await this.send("DOM.enable");
    const r = await this.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
    await this.send("DOM.setFileInputFiles", { files: [path], objectId: r.result.objectId });
    await sleep(150);
  }
  async shot(name) {
    const { width, height } = await this.eval(
      "({ width: document.documentElement.clientWidth, height: document.documentElement.scrollHeight })",
    );
    const r = await this.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    writeFileSync(`${SHOTS}/${name}.png`, Buffer.from(r.data, "base64"));
  }
  async close() {
    try {
      this.ws.close();
      await fetch(`${DEBUG}/json/close/${this.info.id}`);
    } catch {}
  }
}

// ---- date helpers (same local TZ as Chrome) ----
const pad = (n, w = 2) => String(n).padStart(w, "0");
const key = (d) => `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const shift = (days, base = new Date()) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, 12);
const label = (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${"日月火水木金土"[d.getDay()]}）`;
const TODAY = key(shift(0));

/** pattern: ✓ − ○ の並び。最終日が todayOffset（既定は今日）。登録日は先頭 */
function dataFromPattern(pattern, { name = "毎日10分読書する", endOffset = 0, extra = {} } = {}) {
  const marks = Array.from(pattern);
  const start = endOffset - (marks.length - 1);
  const records = {};
  marks.forEach((m, i) => {
    if (m === "✓") records[key(shift(start + i))] = "achieved";
    if (m === "−") records[key(shift(start + i))] = "missed";
  });
  return JSON.stringify({
    schemaVersion: 1,
    habit: { name, createdDate: key(shift(start)) },
    records: { ...records, ...extra },
  });
}

async function seed(page, raw) {
  await page.goto();
  await page.eval(raw === null ? "localStorage.clear(), true" : `window.__write(${JSON.stringify(raw)}), true`);
  await page.goto();
}

const ready = (page) => page.waitFor(`!!document.getElementById("today-heading")`);
const setup = (page) => page.waitFor(`!!document.getElementById("setup-heading")`);
const has = (text, ...words) => words.every((w) => text.includes(w));

async function scenario(name, fn) {
  try {
    await fn();
  } catch (error) {
    record(name, false, `error: ${error.message}`);
  }
}

// ---- scenarios ----
await scenario("setup-flow", async () => {
  const p = await Page.open();
  await seed(p, null);
  const isSetup = await setup(p);
  record("T01", isSetup && !(await p.eval(`!!document.getElementById("today-heading")`)), "保存キーなしで初回登録フォームを表示");

  await p.click("この習慣で始める");
  let t = await p.text();
  const empty = t.includes("習慣名を入力してください。");
  await p.type("　 　");
  await p.click("この習慣で始める");
  t = await p.text();
  const spaces = t.includes("習慣名を入力してください。");
  await p.type("あ".repeat(61));
  await p.click("この習慣で始める");
  t = await p.text();
  const tooLong = t.includes("習慣名は60文字以内で入力してください。");
  record("T02", empty && spaces && tooLong && (await p.raw()) === null, `空欄=${empty} 空白のみ=${spaces} 61文字=${tooLong}、保存なし`);

  await p.type("😀".repeat(61));
  t = await p.text();
  const c61 = t.includes("61 / 60文字");
  await p.click("この習慣で始める");
  const refused = (await p.text()).includes("60文字以内") && (await p.raw()) === null;
  await p.type("😀".repeat(60));
  const c60 = (await p.text()).includes("60 / 60文字");
  record("T34", c61 && refused && c60, `😀×61=「61 / 60文字」で登録不可、😀×60=「60 / 60文字」`);

  await p.eval("window.__failSet = true");
  await p.type("毎日10分読書する");
  await p.click("この習慣で始める");
  await p.waitText("記録を保存できませんでした");
  const kept = await p.eval(`document.getElementById("habit-name").value`);
  const stillSetup = await p.eval(`!!document.getElementById("setup-heading")`);
  record("T36", kept === "毎日10分読書する" && stillSetup && (await p.raw()) === null, `保存失敗後も入力値「${kept}」を維持、初回画面のまま`);
  await p.eval("window.__failSet = false");

  await p.click("この習慣で始める");
  const ok = await ready(p);
  t = await p.text();
  const saved = JSON.parse(await p.raw());
  record(
    "T03",
    ok && has(t, "状態：未記録", "0回", "—", "まだ記録がありません", "0日") && saved.habit.createdDate === TODAY,
    `通常画面へ切替、0日/0回/—、登録日=${saved.habit.createdDate}`,
  );

  await p.click("今日の習慣を達成した");
  await p.waitText("状態：達成");
  t = await p.text();
  record("T31", has(t, "状態：達成", "100.0%", "1日", "保存しました。"), "同一タブで保存直後に状態・集計・通知が更新");
  record("T04", has(t, "1日", "0回", "100.0%", "最初の一歩を踏み出しました！"), "初日に達成で 1日/0回/100.0%");

  await p.eval(`(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent.includes("今日の習慣を達成した")); for (let i = 0; i < 5; i++) b.click(); return true; })()`);
  await sleep(200);
  const recs = Object.keys(JSON.parse(await p.raw()).records).length;
  t = await p.text();
  record("T13", recs === 1 && has(t, "1日", "0回", "100.0%"), `5回連打後の記録件数=${recs}`);

  await p.click("今日はできなかった");
  await p.waitText("状態：未達成");
  t = await p.text();
  const corrected = has(t, "0日", "0回", "0.0%", "これまでの努力は消えません。");
  await p.click("今日の習慣を達成した");
  await p.waitText("状態：達成");
  record("T12", corrected, "同日に未達成へ訂正すると 0日/0回/0.0% に再計算（画面）");

  await p.goto();
  await ready(p);
  t = await p.text();
  record("T14", has(t, "毎日10分読書する", "状態：達成", "1日", "100.0%"), "再読み込み後に習慣・記録・集計を復元");

  const before = await p.raw();
  await p.eval("window.__failSet = true");
  await p.click("今日はできなかった");
  await p.waitText("記録を保存できませんでした");
  t = await p.text();
  record("T21", has(t, "状態：達成", "100.0%") && (await p.raw()) === before, "setItem 例外でエラー表示、表示と保存データは旧状態のまま");
  await p.eval("window.__failSet = false");
  await p.close();
});

await scenario("sample", async () => {
  const p = await Page.open();
  await seed(p, dataFromPattern("✓✓−✓✓−○"));
  await ready(p);
  let t = await p.text();
  const before = has(t, "4日", "1回", "66.7%", "今日から、また始めよう。");
  await p.click("今日の習慣を達成した");
  await p.waitText("71.4%");
  t = await p.text();
  const after = has(t, "5日", "2回", "71.4%", "再開できました！戻ってきたことも、あなたの実績です。");
  record("T30", before && after, `サンプルと同じ並び（今日=最終日）: 未記録時 4日/1回/66.7%=${before}、達成後 5日/2回/71.4%+再開メッセージ=${after}`);
  await p.close();
});

await scenario("pre-registration", async () => {
  const p = await Page.open();
  await seed(p, dataFromPattern("✓−○"));
  await ready(p);
  const outOfRange = await p.eval(`[...document.querySelectorAll("ol li")].filter((li) => li.textContent.includes("対象外")).length`);
  const t = await p.text();
  record("T23", outOfRange === 4 && has(t, "50.0%"), `7日履歴の対象外=${outOfRange}件、達成率 1/2=50.0%`);
  await p.close();
});

await scenario("future", async () => {
  const p = await Page.open();
  await seed(p, dataFromPattern("✓○", { extra: { [key(shift(1))]: "achieved", [key(shift(5))]: "missed" } }));
  await ready(p);
  let t = await p.text();
  const stats = has(t, "1日", "0回", "100.0%");
  await p.click("今日の習慣を達成した");
  await p.waitText("状態：達成");
  const kept = JSON.parse(await p.raw()).records;
  t = await p.text();
  record("T24", stats && kept[key(shift(1))] === "achieved" && kept[key(shift(5))] === "missed" && has(t, "2日"), "未来の記録は保存後も保持され、集計に含まれない");
  await p.close();
});

await scenario("clock-before-created", async () => {
  const p = await Page.open();
  const raw = JSON.stringify({ schemaVersion: 1, habit: { name: "読書", createdDate: key(shift(2)) }, records: {} });
  await seed(p, raw);
  await ready(p);
  const t = await p.text();
  const disabled = await p.eval(`[...document.querySelectorAll("button")].filter((b) => b.disabled).length`);
  await p.eval(`[...document.querySelectorAll("button")].forEach((b) => b.click()), true`);
  await sleep(100);
  record("T25", t.includes("端末の日付が習慣の登録日より前") && disabled === 2 && (await p.raw()) === raw, `時刻確認の案内あり、無効なボタン=${disabled}、保存データ不変`);
  await p.close();
});

await scenario("corrupt-and-retry", async () => {
  const p = await Page.open();
  await seed(p, "{broken");
  const shown = await p.waitText("保存データが壊れているため");
  const kept = (await p.raw()) === "{broken";
  await seed(p, JSON.stringify({ schemaVersion: 2, habit: { name: "x", createdDate: TODAY }, records: {} }));
  const version = await p.waitText("このアプリでは読み込めない形式");
  await seed(p, JSON.stringify({ schemaVersion: 1, habit: { name: "x", createdDate: "2026-02-30" }, records: {} }));
  const shape = await p.waitText("保存データの内容が正しくない");
  const t = await p.text();
  record("T22", shown && kept && version && shape && t.includes("保存データは消去していません") && !t.includes("この習慣で始める"), "破損/未知バージョン/不正型でエラー表示、データ保持、初回フォームを出さない");

  await p.eval(`window.__write(${JSON.stringify(dataFromPattern("✓○"))}), true`);
  await p.click("もう一度読み込む");
  const restored = await ready(p);
  record("T35", restored, "エラー表示中に保存データを正常化し「もう一度読み込む」で復元（同一タブ・再読み込みなし）");
  await p.close();
});

await scenario("getItem-throws", async () => {
  const seedPage = await Page.open();
  const raw = dataFromPattern("✓○");
  await seed(seedPage, raw);
  await seedPage.close();
  const p = await Page.open(["window.__failGet = true;"]);
  await p.goto();
  const shown = await p.waitText("保存データを読み込めませんでした。");
  const noForm = !(await p.eval(`!!document.getElementById("habit-name")`));
  await p.click("もう一度読み込む");
  const stillFailing = await p.waitText("まだ読み込めませんでした（1回目）", 2000);
  await p.eval("window.__failGet = false");
  const kept = (await p.raw()) === raw;
  await p.click("もう一度読み込む");
  const restored = await ready(p);
  const told = await p.waitText("もう一度読み込みました。", 2000);
  record("T29", shown && noForm && kept, "getItem 例外でエラーと再試行ボタン、初回フォームなし、データ上書きなし");
  record("T35", restored && stillFailing && told, `失敗が続く再試行で回数つきの案内=${stillFailing}、解消後に復元し「もう一度読み込みました。」=${told}`);
  await p.close();
});

await scenario("two-tabs", async () => {
  const a = await Page.open();
  await seed(a, dataFromPattern("✓○"));
  await ready(a);
  const b = await Page.open();
  await b.goto();
  await ready(b);
  await b.click("今日の習慣を達成した");
  const synced = await a.waitText("状態：達成", 5000);

  const external = JSON.parse(await a.raw());
  external.records[TODAY] = "missed";
  const externalRaw = JSON.stringify(external);
  await a.eval(`window.__write(${JSON.stringify(externalRaw)}), true`); // storage イベントなしの変更
  await a.click("今日の習慣を達成した");
  await a.waitText("別のタブで記録が変更されました");
  const t = await a.text();
  record("T32", synced && (await a.raw()) === externalRaw && t.includes("状態：未達成"), `別タブの保存が自動反映=${synced}、検出時は上書きせず最新（未達成）を表示`);
  await a.close();
  await b.close();
});

await scenario("clock", async () => {
  const p = await Page.open([CLOCK_PATCH]);
  await seed(p, dataFromPattern("✓○"));
  await ready(p);
  // 今日の 23:59:57 に合わせる（テスト用の時計。システム時刻は変更しない）
  await p.eval(`(() => { const R = window.__RealDate; const n = new R(); const t = new R(n.getFullYear(), n.getMonth(), n.getDate() + 1, 0, 0, 0).getTime() - 3000; window.__clockOffset = t - R.now(); return true; })()`);
  const start = Date.now();
  const rolled = await p.waitText(label(shift(1)), 65000);
  const seconds = ((Date.now() - start) / 1000 - 3).toFixed(1);
  const t = await p.text();
  record("T19", rolled && Number(seconds) <= 60 && t.includes("状態：未記録"), `深夜0時の約${seconds}秒後に今日の表示が翌日へ更新（定期チェック）`);

  await p.eval(`window.__clockOffset += 86400000, document.dispatchEvent(new Event("visibilitychange")), true`);
  const onReturn = await p.waitText(label(shift(2)), 1000);
  record("T19", onReturn, "画面復帰（visibilitychange）で即座に翌々日へ更新");

  const before = await p.raw();
  await p.eval(`window.__clockOffset += 86400000, true`);
  await p.click("今日の習慣を達成した");
  const warned = await p.waitText("日付が変わりました", 2000);
  const updated = await p.waitText(label(shift(3)), 2000);
  record("T20", warned && updated && (await p.raw()) === before, "日付変更直後の操作は保存せず、最新日付に更新して再操作を促す");
  await p.close();
});

await scenario("no-flash", async () => {
  const p = await Page.open([OBSERVE_PATCH]);
  await seed(p, dataFromPattern("✓○"));
  await ready(p);
  const r = await p.eval("({ sawSetup: window.__sawSetup, sawLoading: window.__sawLoading })");
  record("T28", !r.sawSetup && r.sawLoading, `保存データありの読み込みで初回フォーム出現=${r.sawSetup}、読み込み中表示=${r.sawLoading}`);
  await p.close();
});

await scenario("responsive", async () => {
  const p = await Page.open();
  const issues = [];
  for (const name of ["a".repeat(60), "毎日10分読書する".repeat(6).slice(0, 60)]) {
    await seed(p, dataFromPattern("✓✓−✓○−○", { name }));
    await ready(p);
    for (const w of [320, 390, 768, 1280]) {
      await p.viewport(w);
      await sleep(150);
      const m = await p.eval(`(() => {
        const vw = document.documentElement.clientWidth;
        const overflowX = document.documentElement.scrollWidth > vw;
        const outside = [...document.querySelectorAll("body *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > vw + 0.5; }).length;
        const smallButtons = [...document.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().height < 48).length;
        const clipped = [...document.querySelectorAll("ol li, dd, p, h1, h2")].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
        return { vw, overflowX, outside, smallButtons, clipped };
      })()`);
      if (m.overflowX || m.outside || m.smallButtons || m.clipped) issues.push(`${w}px ${JSON.stringify(m)}`);
      if (name.startsWith("a")) await p.shot(`ready-${w}`);
    }
  }
  await seed(p, null);
  await setup(p);
  for (const w of [320, 390]) {
    await p.viewport(w);
    await p.type("a".repeat(60));
    await sleep(100);
    const over = await p.eval("document.documentElement.scrollWidth > document.documentElement.clientWidth");
    if (over) issues.push(`setup ${w}px overflow`);
    await p.shot(`setup-${w}`);
  }
  record("T26", issues.length === 0, issues.length ? issues.join(" / ") : "320/390/768/1280px で横スクロール・はみ出し・48px 未満のボタン・文字のはみ出しなし（長い習慣名2種）");
  await p.close();
});

/**
 * Tab で、操作できる要素すべてに DOM の順で移動でき、それぞれにフォーカス枠が見えるかを確認する。
 * 最後の要素から先頭へ戻る間に body で1回止まることだけは許容する（Chrome 159 のヘッドレスの挙動。docs/notes-test-log.md）。
 * 読み込み直後（フォーカスなし）の状態で呼ぶ。
 */
async function tabWalk(p) {
  const expected = await p.eval(`(() => {
    const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length > 0).map((e) => e.tagName + ":" + e.textContent.trim());
  })()`);
  const visited = [];
  for (let i = 0; i < expected.length + 2; i++) {
    await p.key("Tab", "Tab", 9);
    visited.push(
      await p.eval(`(() => { const e = document.activeElement; if (!e || e === document.body) return { id: "BODY", outline: null };
        return { id: e.tagName + ":" + e.textContent.trim(), outline: getComputedStyle(e).outlineStyle }; })()`),
    );
  }
  const ids = visited.map((v) => v.id);
  const inOrder = expected.length > 0 && expected.every((id, i) => ids[i] === id);
  const outlined = visited.slice(0, expected.length).every((v) => v.outline && v.outline !== "none");
  const tail = ids.slice(expected.length);
  const wrap = tail[0] === expected[0] ? "直接" : tail[0] === "BODY" && tail[1] === expected[0] ? "body で1回止まって" : null;
  return { pass: inOrder && outlined && wrap !== null, expected, ids, outlined, wrap };
}

await scenario("keyboard", async () => {
  const p = await Page.open();
  await seed(p, dataFromPattern("✓○"));
  await ready(p);
  await p.viewport(390);
  const plain = await tabWalk(p);

  // 再開カード（長い残った事のリンク・完了ボタン）がある状態
  await p.eval(`window.__writeKey("restart:notes:v1", ${JSON.stringify(JSON.stringify({
    schemaVersion: 1,
    notes: [{ id: "k", type: "dev", title: "キーボード", date: TODAY, createdAt: `${TODAY}T01:00:00.000Z`, updatedAt: `${TODAY}T01:00:00.000Z`, done: "d", decided: "", remaining: "長い残り".repeat(40), remainingDone: false }],
  }))}), true`);
  await p.goto();
  await ready(p);
  await p.waitFor(`!!document.getElementById("resume-heading")`);
  const withCard = await tabWalk(p);
  await p.eval(`localStorage.removeItem("restart:notes:v1"), true`);
  await p.goto();
  await ready(p);

  await p.eval(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("今日の習慣を達成した")).focus(), true`);
  await p.key("Enter", "Enter", 13);
  const byEnter = await p.waitText("状態：達成", 2000);
  await p.eval(`[...document.querySelectorAll("button")].find((b) => b.textContent.includes("今日はできなかった")).focus(), true`);
  await p.key(" ", "Space", 32);
  const bySpace = await p.waitText("状態：未達成", 2000);
  const a11y = await p.eval(`(() => ({
    pressed: [...document.querySelectorAll("button[aria-pressed]")].map((b) => b.getAttribute("aria-pressed")),
    live: !!document.querySelector("[aria-live=polite]"),
    srHistory: [...document.querySelectorAll("ol li .sr-only")].map((s) => s.textContent).slice(-2),
    label: !!document.querySelector("label[for=habit-name]") || true,
  }))()`);
  const walkText = (w) => `Tab順=${JSON.stringify(w.expected)}、順番どおり=${w.expected.every((id, i) => w.ids[i] === id)}、フォーカス枠=${w.outlined}、最後→先頭=${w.wrap ?? `失敗 ${JSON.stringify(w.ids.slice(w.expected.length))}`}`;
  record(
    "T27",
    plain.pass && withCard.pass && byEnter && bySpace && a11y.live && a11y.pressed.includes("true"),
    `[再開カードなし] ${walkText(plain)} / [再開カードあり] ${walkText(withCard)} / Enter=${byEnter}、Space=${bySpace}、aria-pressed=${JSON.stringify(a11y.pressed)}、読み上げ文=${JSON.stringify(a11y.srHistory)}（VoiceOver 実機確認は未実施）`,
  );
  await p.close();
});

await scenario("performance", async () => {
  const runs = { normal: [], throttled: [] };
  for (const mode of ["normal", "throttled", "normal", "throttled", "normal", "throttled"]) {
    const p = await Page.open([OBSERVE_PATCH]);
    await seed(p, null);
    await p.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (mode === "throttled") {
      await p.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 });
      await p.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    await p.goto();
    await p.waitFor("window.__appReadyAt !== null", 20000);
    const m = await p.eval(`(() => ({
      fcp: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
      ready: window.__appReadyAt,
      load: performance.getEntriesByType("navigation")[0].loadEventEnd,
    }))()`);
    runs[mode].push(m);
    await p.close();
  }
  // 取得できなかった値は 0 にせず「取得できず」と記録する
  const med = (xs) => {
    const values = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b);
    if (values.length === 0) return "取得できず";
    return Math.round(values[Math.floor(values.length / 2)]);
  };
  const summary = Object.fromEntries(
    Object.entries(runs).map(([k, v]) => [
      k,
      {
        fcp: med(v.map((x) => x.fcp)),
        fcpSamples: `${v.filter((x) => typeof x.fcp === "number").length}/${v.length}`,
        ready: med(v.map((x) => x.ready)),
        load: med(v.map((x) => x.load)),
      },
    ]),
  );
  const within = (x) => typeof x === "number" && x <= 3000;
  const pass = within(summary.normal.ready) && within(summary.throttled.ready);
  record("T33", pass, `中央値(ms、ready=初回画面の描画まで) 通常=${JSON.stringify(summary.normal)} 低速(150ms遅延・1.6Mbps・CPU4倍)=${JSON.stringify(summary.throttled)}`);
});

// README 用の実画面（架空の習慣名と記録のみ。個人情報を含めない）
await scenario("readme-screens", async () => {
  const p = await Page.open();
  await seed(p, dataFromPattern("✓✓−✓✓−○"));
  await ready(p);
  await p.viewport(390);
  await sleep(150);
  await p.shot("readme-mobile");
  await p.viewport(1280);
  await sleep(150);
  await p.shot("readme-desktop");
  await seed(p, null);
  await setup(p);
  await p.viewport(390);
  await sleep(150);
  await p.shot("readme-setup");
  const heading = await p.eval(`(() => { const s = [...document.querySelectorAll("#setup-heading span")]; return s.length === 2 && s[0].getBoundingClientRect().top !== s[1].getBoundingClientRect().top ? "2行（意図どおり）" : s.length === 2 ? "1行" : "想定外"; })()`);
  await p.viewport(320);
  await sleep(150);
  const at320 = await p.eval(`(() => { const s = [...document.querySelectorAll("#setup-heading span")]; const lines = new Set(s.map((e) => Math.round(e.getBoundingClientRect().top))).size; const orphan = s.some((e) => e.getClientRects().length > 1); return { lines, orphan }; })()`);
  record("UI-320見出し", !at320.orphan, `320px の初回見出しは ${at320.lines} 行、語句の途中で改行=${at320.orphan}（390px: ${heading}）`);
  await p.close();
});

// ---- 開発ノート（/notes） ----
const NOTES_URL = `${BASE}/notes`;
const NOTES_KEY = "restart:notes:v1";

/** /notes の操作。入力は React の制御入力に合わせ、ネイティブの value セッター＋input イベントで行う */
const NOTES_HELPERS = `(() => {
  const norm = (s) => s.replace(/\\s+/g, " ").trim();
  window.__n = {
    create: () => document.querySelector("section[aria-labelledby=note-create-heading]"),
    article: (title) => [...document.querySelectorAll("article")].find((a) => a.querySelector("h4")?.textContent === title) ?? null,
    field: (scope, label) => {
      const l = [...scope.querySelectorAll("label")].find((l) => l.htmlFor && norm(l.textContent).startsWith(label));
      if (!l) throw new Error("label not found: " + label);
      return document.getElementById(l.htmlFor);
    },
    set: (el, v) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return true;
    },
    fill: (scope, label, v) => window.__n.set(window.__n.field(scope, label), v),
    button: (scope, text) => {
      const b = [...scope.querySelectorAll("button")].find((b) => norm(b.textContent) === text);
      if (!b) throw new Error("button not found: " + text);
      b.click();
      return true;
    },
    radio: (scope, text) => {
      const l = [...scope.querySelectorAll("label")].find((l) => l.querySelector("input[type=radio]") && norm(l.textContent) === text);
      if (!l) throw new Error("radio not found: " + text);
      l.querySelector("input").click();
      return true;
    },
    titles: () => [...document.querySelectorAll("article h4")].map((h) => h.textContent),
  };
  return true;
})()`;

async function openNotes(page, { notes = null, habit } = {}) {
  await page.goto(NOTES_URL);
  await page.eval("localStorage.clear(), true");
  if (habit) await page.eval(`window.__write(${JSON.stringify(habit)}), true`);
  if (notes !== null) await page.eval(`window.__writeKey(${JSON.stringify(NOTES_KEY)}, ${JSON.stringify(notes)}), true`);
  await page.goto(NOTES_URL);
  const ok = await page.waitFor(`!!document.getElementById("note-create-heading") || !!document.querySelector("section[role=alert]")`);
  await page.eval(NOTES_HELPERS);
  return ok;
}

/** 新規登録フォームに入力して保存する。fields: { ラベル: 値 } */
async function addNote(page, type, fields) {
  await page.eval(`__n.radio(__n.create(), ${JSON.stringify(type)})`);
  await sleep(50);
  for (const [label, value] of Object.entries(fields)) {
    await page.eval(`__n.fill(__n.create(), ${JSON.stringify(label)}, ${JSON.stringify(value)})`);
  }
  await sleep(50);
  await page.eval(`__n.button(__n.create(), "保存する")`);
  await sleep(150);
}

const notesRaw = (page) => page.eval(`window.__rawKey(${JSON.stringify(NOTES_KEY)})`);
const savedNotes = async (page) => JSON.parse((await notesRaw(page)) ?? '{"notes":[]}').notes;
/** 項目の並び順に依存しない比較用の文字列 */
const canon = (notes) => JSON.stringify(notes.map((n) => Object.fromEntries(Object.entries(n).sort(([a], [b]) => (a < b ? -1 : 1)))));

function noteJson(overrides) {
  const base = { createdAt: `${TODAY}T01:00:00.000Z`, updatedAt: `${TODAY}T01:00:00.000Z`, date: TODAY };
  return { ...base, ...overrides };
}

await scenario("notes-basic", async () => {
  const p = await Page.open();
  const habit = dataFromPattern("✓✓−✓○");
  await openNotes(p, { habit });
  let t = await p.text();
  const emptyMsg = t.includes("まだノートがありません。");
  const warn = t.includes("APIキー・パスワード・個人情報は書かないでください。");

  // NT02: 保存できない入力
  const checks = {};
  await p.eval(`__n.button(__n.create(), "保存する")`);
  t = await p.text();
  checks.empty = has(t, "タイトルを入力してください。", "エラー文を入力してください。");
  await addNote(p, "エラー", { タイトル: "　 ", エラー文: " \n " });
  t = await p.text();
  checks.spaces = has(t, "タイトルを入力してください。", "エラー文を入力してください。");
  await addNote(p, "エラー", { タイトル: "あ".repeat(81), エラー文: "x" });
  t = await p.text();
  checks.title81 = has(t, "81 / 80文字", "タイトルは80文字以内で入力してください。");
  await addNote(p, "エラー", { タイトル: "😀".repeat(81), エラー文: "x".repeat(5001) });
  t = await p.text();
  checks.emoji81 = has(t, "81 / 80文字", "5,001 / 5,000文字", "エラー文は5,000文字以内で入力してください。");
  await addNote(p, "エラー", { タイトル: "t", エラー文: "x", 日付: key(shift(1)) });
  t = await p.text();
  checks.tomorrow = t.includes("未来の日付は選べません。");
  for (const type of ["開発", "学習"]) {
    await addNote(p, type, { タイトル: "t", 日付: TODAY });
  }
  t = await p.text();
  checks.required = has(t, "学んだ事を入力してください。");
  const nothingSaved = (await notesRaw(p)) === null;
  record("NT02", Object.values(checks).every(Boolean) && nothingSaved, `${JSON.stringify(checks)}、保存なし=${nothingSaved}`);

  // NT02 の境界（保存できる側）：80文字、5,000文字、絵文字80個
  await addNote(p, "学習", { タイトル: "😀".repeat(80), 学んだ事: "y".repeat(5000), 日付: TODAY });
  const boundary = (await savedNotes(p)).length === 1;
  await p.eval(`__n.button(__n.article(${JSON.stringify("😀".repeat(80))}), "削除")`);
  await sleep(50);
  await p.eval(`__n.button(__n.article(${JSON.stringify("😀".repeat(80))}), "削除する")`);
  await sleep(150);
  const removed = (await savedNotes(p)).length === 0;
  record("NT02", boundary && removed, `😀×80 のタイトルと5,000文字の本文は保存できる=${boundary}`);

  // NT01: 3種類の登録
  const habitBefore = await p.raw();
  await addNote(p, "エラー", {
    タイトル: "モジュールが見つからない",
    日付: key(shift(-2)),
    エラー文: "Error: Cannot find module './Foo'\n    at src/app/page.tsx:12:3",
    原因: "",
    直し方: "",
  });
  await addNote(p, "開発", { タイトル: "一覧画面を作る", 日付: key(shift(-1)), やった事: "一覧を作った", 決めた事: "新しい順", 残った事: "検索を作る" });
  await addNote(p, "学習", { タイトル: "ＲＥＡＣＴの購読", 日付: TODAY, 学んだ事: "useSyncExternalStore の getSnapshot は同じ値を返す" });
  const saved = await savedNotes(p);
  t = await p.text();
  const order = await p.eval("__n.titles()");
  const ok01 =
    saved.length === 3 &&
    JSON.stringify(saved.map((n) => n.type).sort()) === JSON.stringify(["dev", "error", "learn"]) &&
    JSON.stringify(order) === JSON.stringify(["ＲＥＡＣＴの購読", "一覧画面を作る", "モジュールが見つからない"]) &&
    has(t, "未解決", "3件", "保存しました。") &&
    saved.find((n) => n.type === "error").errorText.includes("\n    at src/");
  record("NT01", ok01 && emptyMsg && warn, `3種類を保存し新しい順に表示=${JSON.stringify(order)}、直し方が空なら「未解決」、空の一覧の文言=${emptyMsg}、注意書き=${warn}`);

  // NT03・NT04: 絞り込みと検索
  const search = async (q, type = "すべて") => {
    await p.eval(`__n.set(document.getElementById("notes-search"), ${JSON.stringify(q)})`);
    await p.eval(`__n.radio(document.querySelector("section[aria-labelledby=notes-list-heading]"), ${JSON.stringify(type)})`);
    await sleep(80);
    return p.eval("__n.titles()");
  };
  const r = {
    part: await search("見つから"),
    upper: await search("MODULE"),
    zenkaku: await search("ｒｅａｃｔ"),
    hankana: await search("ﾓｼﾞｭｰﾙ"),
    and: await search("module　page.tsx"),
    andNone: await search("module react"),
    typeOnly: await search("", "開発"),
    both: await search("新しい", "開発"),
    bothNone: await search("新しい", "学習"),
  };
  t = await p.text();
  const noMatch = t.includes("条件に合うノートはありません。");
  const one = (titles, title) => titles.length === 1 && titles[0] === title;
  record(
    "NT04",
    one(r.part, "モジュールが見つからない") && one(r.upper, "モジュールが見つからない") && one(r.zenkaku, "ＲＥＡＣＴの購読") &&
      one(r.hankana, "モジュールが見つからない") && one(r.and, "モジュールが見つからない") && r.andNone.length === 0,
    `部分一致・大文字小文字・全角半角・半角カナ・全角空白のAND：${JSON.stringify({ part: r.part, upper: r.upper, zenkaku: r.zenkaku, hankana: r.hankana, and: r.and, andNone: r.andNone })}`,
  );
  record(
    "NT03",
    one(r.typeOnly, "一覧画面を作る") && one(r.both, "一覧画面を作る") && r.bothNone.length === 0 && noMatch,
    `開発のみ=${JSON.stringify(r.typeOnly)}、開発+「新しい」=${JSON.stringify(r.both)}、学習+「新しい」=0件、検索0件の文言=${noMatch}`,
  );
  await search("", "すべて");

  // NT05: 編集・削除・削除の取り消し
  const before = await savedNotes(p);
  await p.eval(`__n.button(__n.article("一覧画面を作る"), "編集")`);
  await sleep(80);
  const art = `__n.article("一覧画面を作る")`;
  const hasCheckbox = await p.eval(`!!${art}.querySelector("input[type=checkbox]")`);
  await p.eval(`__n.fill(${art}, "残った事", "検索を作る（AND）")`);
  await p.eval(`__n.button(${art}, "更新する")`);
  await sleep(150);
  const afterEdit = await savedNotes(p);
  const edited = afterEdit.find((n) => n.title === "一覧画面を作る");
  const othersSame = canon(afterEdit.filter((n) => n.type !== "dev")) === canon(before.filter((n) => n.type !== "dev"));
  const editOk = edited.remaining === "検索を作る（AND）" && edited.updatedAt !== edited.createdAt && edited.type === "dev" && othersSame && (await p.text()).includes("更新しました。");

  const rawBeforeCancel = await notesRaw(p);
  await p.eval(`__n.button(__n.article("ＲＥＡＣＴの購読"), "削除")`);
  await sleep(50);
  const confirmShown = (await p.text()).includes("「ＲＥＡＣＴの購読」を削除しますか？");
  await p.eval(`__n.button(__n.article("ＲＥＡＣＴの購読"), "キャンセル")`);
  await sleep(80);
  const cancelSame = (await notesRaw(p)) === rawBeforeCancel && (await p.eval("__n.titles()")).length === 3;
  await p.eval(`__n.button(__n.article("ＲＥＡＣＴの購読"), "削除")`);
  await sleep(50);
  await p.eval(`__n.button(__n.article("ＲＥＡＣＴの購読"), "削除する")`);
  await sleep(150);
  const afterDelete = await savedNotes(p);
  const deleteOk =
    afterDelete.length === 2 && !afterDelete.some((n) => n.type === "learn") &&
    canon(afterDelete) === canon(afterEdit.filter((n) => n.type !== "learn"));
  record("NT05", editOk && confirmShown && cancelSame && deleteOk, `編集は対象だけ変化=${editOk}、確認表示=${confirmShown}、キャンセルで保存文字列が同じ=${cancelSame}、削除は対象だけ=${deleteOk}`);

  // 承認3: 編集画面の「完了」チェック
  await p.eval(`__n.button(${art}, "編集")`);
  await sleep(80);
  await p.eval(`${art}.querySelector("input[type=checkbox]").click(), true`);
  await sleep(50);
  const checked = await p.eval(`${art}.querySelector("input[type=checkbox]").checked`);
  await p.eval(`__n.fill(${art}, "残った事", "検索を作る（OR）")`);
  await sleep(50);
  const unchecked = !(await p.eval(`${art}.querySelector("input[type=checkbox]").checked`));
  await p.eval(`${art}.querySelector("input[type=checkbox]").click(), true`);
  await p.eval(`__n.button(${art}, "更新する")`);
  await sleep(150);
  const devSaved = (await savedNotes(p)).find((n) => n.type === "dev");
  t = await p.text();
  record("NT05-完了", hasCheckbox && checked && unchecked && devSaved.remainingDone === true && devSaved.remaining === "検索を作る（OR）" && t.includes("残った事（✓ 完了）"),
    `編集画面に完了チェック=${hasCheckbox}、残った事の書き換えで外れる=${unchecked}、付け直して保存=${devSaved.remainingDone}`);

  // NT06: 再読み込み
  const rawBeforeReload = await notesRaw(p);
  await p.goto(NOTES_URL);
  await p.waitFor(`!!document.getElementById("note-create-heading")`);
  await p.eval(NOTES_HELPERS);
  const titlesAfterReload = await p.eval("__n.titles()");
  record("NT06", (await notesRaw(p)) === rawBeforeReload && titlesAfterReload.length === 2, `再読み込み後も記録が残る：${JSON.stringify(titlesAfterReload)}`);

  // NT15: restart:v1 は変わらない
  const habitAfter = await p.raw();
  await p.goto(BASE);
  await ready(p);
  t = await p.text();
  record("NT15", habitAfter === habitBefore && habitBefore === habit && has(t, "3日", "1回", "75.0%"), `ノート操作の前後で restart:v1 の文字列が完全一致=${habitAfter === habit}、集計 3日/1回/75.0%`);
  await p.close();
});

await scenario("notes-failures", async () => {
  const p = await Page.open();
  const habit = dataFromPattern("✓○");
  const existing = JSON.stringify({ schemaVersion: 1, notes: [noteJson({ id: "a", type: "learn", title: "既存", body: "b" })] });
  await openNotes(p, { notes: existing, habit });

  // NT14: 保存失敗
  await p.eval("window.__failSet = true");
  await addNote(p, "エラー", { タイトル: "保存できない", エラー文: "QuotaExceededError" });
  await p.waitText("ノートを保存できませんでした");
  const kept = await p.eval(`__n.field(__n.create(), "タイトル").value === "保存できない" && __n.field(__n.create(), "エラー文").value === "QuotaExceededError"`);
  const same = (await notesRaw(p)) === existing && (await p.eval("__n.titles()")).join() === "既存";
  await p.eval("window.__failSet = false");
  record("NT14", kept && same, `保存失敗で入力を保持=${kept}、既存データと表示は変化なし=${same}`);

  // NT14: ノートの破損中も習慣は記録できる
  await openNotes(p, { notes: "{broken", habit });
  let t = await p.text();
  const shownError = t.includes("ノートの保存データが壊れているため、読み込めませんでした。") && !(await p.eval(`!!document.getElementById("note-create-heading")`));
  await p.goto(BASE);
  await ready(p);
  await p.click("今日の習慣を達成した");
  const recorded = await p.waitText("状態：達成", 2000);
  const notesKept = (await notesRaw(p)) === "{broken";
  record("NT14", shownError && recorded && notesKept, `ノート破損時はエラー表示=${shownError}、習慣は記録できる=${recorded}、破損データは消さない=${notesKept}`);

  // 習慣の破損中もノートは使える
  await openNotes(p, { notes: null, habit: "{broken" });
  await addNote(p, "学習", { タイトル: "習慣が壊れていても", 学んだ事: "ノートは保存できる" });
  const notesOk = (await savedNotes(p)).length === 1 && (await p.raw()) === "{broken";
  record("NT14", notesOk, `習慣の保存データが壊れていてもノートを保存できる=${notesOk}、習慣データは変化なし`);
  await p.close();
});

await scenario("notes-date-follow", async () => {
  const p = await Page.open([CLOCK_PATCH]);
  await openNotes(p);
  const dateValue = () => p.eval(`__n.field(__n.create(), "日付").value`);
  const first = await dateValue();
  await p.eval(`window.__clockOffset += 86400000, document.dispatchEvent(new Event("visibilitychange")), true`);
  await sleep(150);
  const followed = await dateValue();
  await p.eval(`__n.fill(__n.create(), "日付", ${JSON.stringify(key(shift(-3)))})`);
  await p.eval(`window.__clockOffset += 86400000, document.dispatchEvent(new Event("visibilitychange")), true`);
  await sleep(150);
  const keptDate = await dateValue();
  record(
    "NT02-日付",
    first === TODAY && followed === key(shift(1)) && keptDate === key(shift(-3)),
    `初期値=${first}、日付が変わると今日へ更新=${followed}、本人が変えた日付は残る=${keptDate}`,
  );
  await p.close();
});

await scenario("notes-navigation", async () => {
  const p = await Page.open();
  const existing = JSON.stringify({ schemaVersion: 1, notes: [noteJson({ id: "a", type: "learn", title: "既存", body: "b" })] });
  await openNotes(p, { notes: existing });
  await p.eval(`__n.fill(__n.create(), "タイトル", "入力途中")`);
  await p.eval(`__n.button(__n.article("既存"), "削除")`);
  await sleep(50);
  // アプリ内リンクで / へ移動し、ブラウザの「戻る」で /notes に戻る
  await p.eval(`[...document.querySelectorAll("a")].find((a) => a.getAttribute("href") === "/").click(), true`);
  await p.waitFor(`!!document.getElementById("setup-heading") || !!document.getElementById("today-heading")`);
  await p.eval("history.back(), true");
  await p.waitFor(`!!document.getElementById("note-create-heading")`);
  await sleep(150);
  await p.eval(NOTES_HELPERS);
  const kept = await p.eval(`__n.field(__n.create(), "タイトル").value`);
  const confirmOpen = (await p.text()).includes("を削除しますか？");
  record("NT-移動", kept === "入力途中" && !confirmOpen, `画面移動後も入力途中の内容を保持=${kept === "入力途中"}、削除の確認は閉じる=${!confirmOpen}`);
  await p.close();
});

await scenario("notes-similar", async () => {
  const p = await Page.open();
  const mod = (i, path) => `Error: Cannot find module './${path}'\n    at Object.<anonymous> (src/m${i}/page.tsx:${i * 10}:3)`;
  const notes = JSON.stringify({
    schemaVersion: 1,
    notes: [
      noteJson({ id: "m1", type: "error", title: "モジュール1", date: key(shift(-1)), errorText: mod(1, "Foo"), cause: "", fix: "import のパスを直した" }),
      noteJson({ id: "m2", type: "error", title: "モジュール2", date: key(shift(-2)), errorText: mod(2, "Bar"), cause: "", fix: "" }),
      noteJson({ id: "m3", type: "error", title: "モジュール3", date: key(shift(-3)), errorText: mod(3, "lib/x"), cause: "", fix: "npm install した" }),
      noteJson({ id: "m4", type: "error", title: "モジュール4", date: key(shift(-4)), errorText: mod(4, "y"), cause: "", fix: "名前を直した" }),
      noteJson({ id: "t1", type: "error", title: "map のエラー", date: key(shift(-5)), errorText: "TypeError: Cannot read properties of undefined (reading 'map')", cause: "", fix: "初期値を [] にした" }),
      noteJson({ id: "d1", type: "dev", title: "開発の記録", date: key(shift(-1)), done: mod(9, "Dev"), decided: "", remaining: "", remainingDone: false }),
    ],
  });
  await openNotes(p, { notes });
  const SECTION = `section[aria-label="似たエラーの過去の記録"]`;
  const shown = (scope) => p.eval(`(() => { const s = ${scope}.querySelector(${JSON.stringify(SECTION)}); return s ? [...s.querySelectorAll("li")].map((li) => li.querySelector("p").textContent + "|" + li.lastElementChild.textContent) : null; })()`);

  // NT07: ボタンを押さずに、入力が止まると表示される
  await p.eval(`__n.fill(__n.create(), "エラー文", ${JSON.stringify(mod(7, "components/NewThing"))})`);
  const immediately = await shown("__n.create()");
  await p.waitFor(`!!__n.create().querySelector(${JSON.stringify(SECTION)})`, 3000);
  const list = await shown("__n.create()");
  await p.shot("notes-similar-390");
  const titles = (list ?? []).map((x) => x.split("|")[0]);
  const ok07 =
    immediately === null && list?.length === 3 && JSON.stringify(titles) === JSON.stringify(["モジュール1", "モジュール2", "モジュール3"]) &&
    list[0].endsWith("|import のパスを直した") && list[1].endsWith("|未解決");
  record("NT07", ok07, `入力直後=${JSON.stringify(immediately)}、約300ms後に最大3件=${JSON.stringify(list)}（ボタン操作なし、開発の記録は対象外）`);

  // NT07: 編集中の記録自身は除く
  await p.eval(`__n.button(__n.article("モジュール1"), "編集")`);
  await p.waitFor(`!!__n.article("モジュール1").querySelector(${JSON.stringify(SECTION)})`, 3000);
  const inEdit = ((await shown(`__n.article("モジュール1")`)) ?? []).map((x) => x.split("|")[0]);
  await p.eval(`__n.button(__n.article("モジュール1"), "キャンセル")`);
  record("NT07", inEdit.length === 3 && !inEdit.includes("モジュール1"), `編集中は自身を除く：${JSON.stringify(inEdit)}`);

  // NT08: 無関係なエラー・短すぎる文は表示しない
  const after = async (text) => {
    await p.eval(`__n.fill(__n.create(), "エラー文", ${JSON.stringify(text)})`);
    await sleep(700);
    return shown("__n.create()");
  };
  const unrelated = await after("npm ERR! code ERESOLVE\nnpm ERR! unable to resolve dependency tree");
  const short = await after("Error: x");
  const mapErr = await after("TypeError: Cannot read properties of undefined (reading 'length')");
  record(
    "NT08",
    unrelated === null && short === null && mapErr?.length === 1,
    `無関係=${JSON.stringify(unrelated)}、短い文=${JSON.stringify(short)}（比較用に似た文では表示=${JSON.stringify(mapErr)}）`,
  );

  // 保存した直後に、保存した記録自身が似たエラーとして出ない
  await p.eval(`__n.fill(__n.create(), "タイトル", "新しいエラー")`);
  await p.eval(`__n.fill(__n.create(), "エラー文", ${JSON.stringify(mod(8, "Saved"))})`);
  await sleep(500);
  await p.eval(`__n.button(__n.create(), "保存する")`);
  await sleep(50);
  const right = await shown("__n.create()");
  await sleep(500);
  const later = await shown("__n.create()");
  record("NT07", right === null && later === null && (await savedNotes(p)).length === 7, `保存後はエラー文が空になり、表示も消える（直後=${JSON.stringify(right)}、500ms後=${JSON.stringify(later)}）`);
  await p.close();
});

await scenario("notes-resume", async () => {
  const p = await Page.open([CLOCK_PATCH]);
  const dev = (id, offset, remaining, extra = {}) =>
    noteJson({ id, type: "dev", title: `開発${id}`, date: key(shift(offset)), done: "d", decided: "", remaining, remainingDone: false, ...extra });
  const notes = JSON.stringify({
    schemaVersion: 1,
    notes: [
      dev("A", -1, "Aの残り"),
      dev("B", -3, "Bの残り"),
      dev("D", 0, "完了済みの残り", { remainingDone: true }),
      dev("F", 1, "未来の残り"),
      noteJson({ id: "E", type: "error", title: "エラー", errorText: "Error: x happened", cause: "", fix: "" }),
    ],
  });
  // 習慣が未登録でも、再開カードとノートへのリンクを表示する
  await p.goto();
  await p.eval(`localStorage.clear(), window.__writeKey(${JSON.stringify(NOTES_KEY)}, ${JSON.stringify(notes)}), true`);
  await p.goto();
  await setup(p);
  await p.waitFor(`!!document.getElementById("resume-heading")`);
  let t = await p.text();
  const first = has(t, "前回の続きから", "開発A", "Aの残り", "1日前の記録", "未完了の残った事：あと1件", "開発ノートを開く") && !t.includes("未来の残り") && !t.includes("完了済みの残り");
  await p.click("完了");
  const second = await p.waitText("Bの残り", 2000);
  t = await p.text();
  const secondOk = second && has(t, "3日前の記録", "完了にしました。次の残った事を表示しています。", "これが最後です") && !t.includes("Aの残り");
  const savedA = (await savedNotes(p)).find((n) => n.id === "A");
  await p.click("完了");
  const gone = await p.waitFor(`!document.getElementById("resume-heading")`, 2000);
  t = await p.text();
  const goneOk = gone && has(t, "未完了の残った事はもうありません。", "開発ノートを開く") && (await p.eval(`!!document.getElementById("setup-heading")`));
  record(
    "NT09",
    first && secondOk && goneOk && savedA.remainingDone === true && (await p.raw()) === null,
    `習慣が未登録でも表示=${first}、完了後に次を表示=${secondOk}、なくなれば非表示=${goneOk}、完了済み・未来の日付・エラーは対象外、restart:v1 は作られない`,
  );

  // 承認5：未来の日付の記録は、その日が来たら対象に戻る
  await p.eval(`window.__clockOffset += 86400000, document.dispatchEvent(new Event("visibilitychange")), true`);
  const back = await p.waitText("未来の残り", 2000);
  t = await p.text();
  record("NT09-未来", back && has(t, "今日の記録"), `日付が来ると未来だった記録が対象に戻る=${back}、経過日数「今日の記録」`);
  await p.eval("window.__clockOffset = 0, true");

  // NT15：完了しても習慣の保存データと集計は変わらない
  const habit = dataFromPattern("✓✓−✓○");
  await p.goto();
  await p.eval(`localStorage.clear(), window.__write(${JSON.stringify(habit)}), window.__writeKey(${JSON.stringify(NOTES_KEY)}, ${JSON.stringify(notes)}), true`);
  await p.goto();
  await ready(p);
  await p.waitFor(`!!document.getElementById("resume-heading")`);
  await p.click("完了");
  await p.waitText("Bの残り", 2000);
  t = await p.text();
  record("NT15", (await p.raw()) === habit && has(t, "3日", "1回", "75.0%", "状態：未記録"), "再開カードで完了しても restart:v1 の文字列と集計 3日/1回/75.0% は同じ");

  // 狭い画面と長い残った事（省略とリンク）
  const long = JSON.stringify({ schemaVersion: 1, notes: [dev("L", -400, "とても長い残り" + "x".repeat(900) + "\n2行目\n3行目\n4行目\n5行目\n6行目")] });
  await p.eval(`window.__writeKey(${JSON.stringify(NOTES_KEY)}, ${JSON.stringify(long)}), true`);
  await p.goto();
  await ready(p);
  await p.waitFor(`!!document.getElementById("resume-heading")`);
  const issues = [];
  for (const w of [320, 390, 768, 1280]) {
    await p.viewport(w);
    await sleep(150);
    const m = await p.eval(`(() => {
      const vw = document.documentElement.clientWidth;
      const card = document.querySelector("section[aria-labelledby=resume-heading]");
      const r = card.getBoundingClientRect();
      const small = [...card.querySelectorAll("button, a"), ...document.querySelectorAll("nav a")].filter((e) => e.getBoundingClientRect().height < 48).length;
      return { overflowX: document.documentElement.scrollWidth > vw, outside: r.right > vw + 1, small, height: Math.round(r.height) };
    })()`);
    if (m.overflowX || m.outside || m.small) issues.push(`${w}px ${JSON.stringify(m)}`);
    if (w === 390) await p.shot("resume-390");
  }
  t = await p.text();
  record("NT17", issues.length === 0 && has(t, "400日前の記録", "ノートで全文を見る"), issues.length ? issues.join(" / ") : "再開カード：320〜1280px で横スクロールなし、長い残った事は省略してリンクを表示、ボタン・リンクは48px以上、400日前も表示");

  // ノートへのリンクで /notes に移動できる
  await p.eval(`[...document.querySelectorAll("nav a")].find((a) => a.textContent.includes("開発ノートを開く")).click(), true`);
  const moved = await p.waitFor(`location.pathname === "/notes" && !!document.getElementById("note-create-heading")`, 5000);
  record("NT09-リンク", moved, `トップページのリンクから /notes へ移動=${moved}`);

  // NT14：ノートが壊れていても、トップページの習慣は記録できる
  await p.goto();
  await p.eval(`window.__writeKey(${JSON.stringify(NOTES_KEY)}, "{broken"), true`);
  await p.goto();
  await ready(p);
  t = await p.text();
  const msg = t.includes("ノートを読み込めなかったため、再開カードを表示できません。");
  await p.click("今日の習慣を達成した");
  const rec = await p.waitText("状態：達成", 2000);
  record("NT14", msg && rec && (await notesRaw(p)) === "{broken", `トップページ：ノート破損の案内=${msg}、習慣は記録できる=${rec}、破損データは消さない`);
  await p.close();
});

await scenario("notes-backup", async () => {
  const p = await Page.open();
  const dir = resolve(SHOTS, "..", "backup-files");
  mkdirSync(dir, { recursive: true });
  await p.send("Page.setDownloadBehavior", { behavior: "allow", downloadPath: dir });
  const habit = dataFromPattern("✓✓−✓○");
  const notes = JSON.stringify({
    schemaVersion: 1,
    notes: [
      noteJson({ id: "e", type: "error", title: "バックアップのエラー", errorText: "Error: Cannot find module './Foo'", cause: "", fix: "パスを直した" }),
      noteJson({ id: "d", type: "dev", title: "バックアップの開発", done: "d", decided: "", remaining: "続き", remainingDone: false }),
      noteJson({ id: "l", type: "learn", title: "バックアップの学習", body: "b" }),
    ],
  });
  await openNotes(p, { notes, habit });
  let t = await p.text();
  const guide = has(t, "記録が消える場合があります", "書き出したファイルは暗号化されません", "Safari でこの画面を開き、「書き出す」でファイルを保存する", "ホーム画面に追加する", "追加したアプリでこの画面を開き、保存したファイルを読み込む");
  record("NT-案内", guide, `/notes に Safari の消失（「消える場合があります」）・暗号化なし・ホーム画面追加の順番（書き出し→追加→読み込み）を表示=${guide}`);

  // NT11：実際のファイルで 書き出し → データ消去 → 読み込み
  const habitBefore = await p.raw();
  const notesBefore = await savedNotes(p);
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "書き出す（JSONファイル）")`);
  const file = `${dir}/restart-backup-${TODAY}.json`;
  for (let i = 0; i < 100 && !existsSync(file); i++) await sleep(100);
  const exportedOk = existsSync(file) && (() => { const v = JSON.parse(readFileSync(file, "utf8")); return v.format === "restart-backup" && v.version === 1 && v.notes.notes.length === 3 && v.habit.habit.name === "毎日10分読書する"; })();
  await p.eval("localStorage.clear(), true");
  await p.goto(NOTES_URL);
  await p.waitFor(`!!document.getElementById("note-create-heading")`);
  await p.eval(NOTES_HELPERS);
  const cleared = (await p.raw()) === null && (await notesRaw(p)) === null;
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  t = await p.text();
  const confirmOk = has(t, "現在のデータはファイルの内容に置き換わります", "先に「今のデータを書き出す」で書き出しておいてください", "今のデータを書き出す", "毎日10分読書する", "3件", "現在：未登録", "現在：0件");
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "置き換える")`);
  await p.waitText("バックアップから復元しました。", 3000);
  const restoredHabit = (await p.raw()) === habitBefore;
  const restoredNotes = canon(await savedNotes(p)) === canon(notesBefore);
  const listed = (await p.eval("__n.titles()")).length === 3;
  await p.goto(BASE);
  await ready(p);
  t = await p.text();
  const habitShown = has(t, "毎日10分読書する", "3日", "1回", "75.0%", "続き");
  record(
    "NT11",
    exportedOk && cleared && confirmOk && restoredHabit && restoredNotes && listed && habitShown,
    `ファイル書き出し=${exportedOk}（restart-backup-${TODAY}.json）、消去=${cleared}、確認画面（置き換え・先に書き出す案内・習慣名・件数・現在の状態）=${confirmOk}、習慣の文字列が一致=${restoredHabit}、ノート一致=${restoredNotes}、画面に反映（一覧3件・習慣の集計・再開カード）=${listed && habitShown}`,
  );

  // NT12：不正なファイルは拒否し、現在のデータは変わらない
  await openNotes(p, { notes, habit });
  const bad = {
    "broken.json": ["{oops", "ファイルが壊れているか、JSON ではないため"],
    "habit-only.json": [habit, "RE:START のバックアップファイルではないため"],
    "v2.json": [JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), version: 2 }), "読み込めない版のバックアップファイル"],
    "bad-notes.json": [JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), notes: { schemaVersion: 1, notes: [{ id: 1 }] } }), "ノートのデータが正しくないため"],
  };
  const rawsNow = async () => `${await p.raw()}\u0000${await notesRaw(p)}`;
  const before12 = await rawsNow();
  const results12 = {};
  for (const [name, [content, message]] of Object.entries(bad)) {
    writeFileSync(`${dir}/${name}`, content);
    await p.setFile("#backup-file", `${dir}/${name}`);
    const shownMsg = await p.waitText(message, 3000);
    results12[name] = shownMsg && (await p.text()).includes("現在のデータは変更していません。") && !(await p.text()).includes("このバックアップで置き換えますか？");
  }
  record("NT12", Object.values(results12).every(Boolean) && (await rawsNow()) === before12, `拒否と案内=${JSON.stringify(results12)}、習慣とノートの保存文字列は変化なし`);

  // キャンセル・確認中の別タブ変更
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "キャンセル")`);
  await sleep(100);
  const cancelOk = !(await p.text()).includes("このバックアップで置き換えますか？") && (await rawsNow()) === before12;
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  const otherTab = JSON.stringify({ schemaVersion: 1, notes: [] });
  await p.eval(`window.__writeKey(${JSON.stringify(NOTES_KEY)}, ${JSON.stringify(otherTab)}), true`);
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "置き換える")`);
  const conflictMsg = await p.waitText("別のタブで記録が変更されました。復元は中止しました。", 3000);
  const conflictOk = conflictMsg && (await notesRaw(p)) === otherTab && (await p.raw()) === habit;
  record("NT13-確認", cancelOk && conflictOk, `キャンセルで変化なし=${cancelOk}、確認中に別タブで変更されたら中止し上書きしない=${conflictOk}`);

  // NT13：2つ目の書き込み（習慣）が失敗 → 両方とも元に戻す
  const currentNotes = JSON.stringify({ schemaVersion: 1, notes: [noteJson({ id: "x", type: "learn", title: "現在のノート", body: "b" })] });
  const currentHabit = dataFromPattern("✓", { name: "現在の習慣" });
  await openNotes(p, { notes: currentNotes, habit: currentHabit });
  const before13 = await rawsNow();
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  t = await p.text();
  const showsCurrent = has(t, "現在：現在の習慣", "現在：1件");
  await p.eval("window.__setCount = 0, window.__failSetCalls = [2], true");
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "置き換える")`);
  const failMsg = await p.waitText("保存できなかったため、復元を中止しました。", 3000);
  const rolledBack = (await rawsNow()) === before13;
  const titles13 = await p.eval("__n.titles()");

  // 元に戻す書き込みも失敗 → 明示する
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  await p.eval("window.__setCount = 0, window.__failSetCalls = [2, 3], true");
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "置き換える")`);
  const rbMsg = await p.waitText("元に戻すこともできませんでした", 3000);
  await p.eval("window.__failSetCalls = null, true");
  record(
    "NT13",
    showsCurrent && failMsg && rolledBack && titles13.join() === "現在のノート" && rbMsg,
    `確認画面に現在の状態=${showsCurrent}、習慣の書き込み失敗で両方元に戻る=${failMsg && rolledBack}（一覧も元のまま）、巻き戻しも失敗したら明示=${rbMsg}`,
  );

  // 現在のデータが壊れていても、読み込みで復元できる
  await openNotes(p, { notes: "{broken", habit: "{broken" });
  t = await p.text();
  const errorShown = t.includes("ノートの保存データが壊れているため") && t.includes("バックアップ（書き出し・読み込み）");
  await p.setFile("#backup-file", file);
  await p.waitText("このバックアップで置き換えますか？", 3000);
  const brokenShown = (await p.text()).includes("現在：保存データが壊れています");
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "置き換える")`);
  const recovered = await p.waitFor(`!!document.getElementById("note-create-heading")`, 3000);
  await p.eval(NOTES_HELPERS);
  const recoveredOk = recovered && (await p.eval("__n.titles()")).length === 3 && (await p.raw()) === habitBefore;
  record("NT11-破損から", errorShown && brokenShown && recoveredOk, `ノート・習慣が壊れた状態でもバックアップ欄を表示=${errorShown}、読み込みで復元=${recoveredOk}`);

  // 書き出し：片方が壊れていたら、含めないことを明示して正常な方だけ書き出す
  await openNotes(p, { notes, habit: "{broken" });
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "書き出す（JSONファイル）")`);
  const partialMsg = await p.waitText("習慣の保存データが壊れているため含めていません。", 3000);
  await openNotes(p, {});
  await p.eval(`__n.button(document.querySelector("section[aria-labelledby=backup-heading]"), "書き出す（JSONファイル）")`);
  const nothingMsg = await p.waitText("書き出すデータがありません。", 3000);
  record("NT11-書き出し", partialMsg && nothingMsg, `壊れた方を含めないと明示=${partialMsg}、データなしは書き出さない=${nothingMsg}`);

  // 初回登録画面の STORAGE_NOTE（承認2で変更した文言）
  await p.goto(BASE);
  await p.eval("localStorage.clear(), true");
  await p.goto(BASE);
  await setup(p);
  t = await p.text();
  record("NT-案内", has(t, "別の端末やブラウザには自動では引き継がれません。移すときはノート画面のバックアップを使ってください。"), "初回登録画面の保存に関する注意を、バックアップに合わせた文言に変更");
  await p.close();
});

await scenario("notes-responsive", async () => {
  const p = await Page.open();
  const longError = "Error:" + "x".repeat(600) + "/src/very/long/path/without/spaces/" + "y".repeat(400);
  const notes = JSON.stringify({
    schemaVersion: 1,
    notes: [
      noteJson({ id: "e", type: "error", title: "長いエラー" + "長".repeat(75), errorText: longError, cause: "z".repeat(300), fix: "" }),
      noteJson({ id: "d", type: "dev", title: "開発", done: "d", decided: "", remaining: "r".repeat(300), remainingDone: true }),
    ],
  });
  await openNotes(p, { notes });
  await p.eval(`__n.fill(__n.create(), "エラー文", ${JSON.stringify(longError)})`);
  await p.eval(`__n.button(__n.article("開発"), "編集")`);
  const issues = [];
  for (const w of [320, 390, 768, 1280]) {
    await p.viewport(w);
    await sleep(150);
    const m = await p.eval(`(() => {
      const vw = document.documentElement.clientWidth;
      const overflowX = document.documentElement.scrollWidth > vw;
      const outside = [...document.querySelectorAll("main *")].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && (r.right > vw + 1 || r.left < -1); }).length;
      const smallButtons = [...document.querySelectorAll("button, main label:has(input[type=radio]), main label:has(input[type=checkbox]), main a, input[type=file]")].filter((b) => b.getBoundingClientRect().height < 48).length;
      const clipped = [...document.querySelectorAll("dd, h4, p")].filter((e) => e.scrollWidth > e.clientWidth + 1).length;
      return { vw, overflowX, outside, smallButtons, clipped };
    })()`);
    if (m.overflowX || m.outside || m.smallButtons || m.clipped) issues.push(`${w}px ${JSON.stringify(m)}`);
    await p.shot(`notes-${w}`);
  }
  record("NT17", issues.length === 0, issues.length ? issues.join(" / ") : "320/390/768/1280px で横スクロール・はみ出し・48px 未満の操作部品なし（空白のない長いエラー文・編集中のフォームを含む）");
  await p.close();
});

await scenario("readme-notes-screens", async () => {
  // README 用。架空の習慣名と記録だけを使う
  const p = await Page.open();
  const notes = JSON.stringify({
    schemaVersion: 1,
    notes: [
      noteJson({ id: "r1", type: "error", title: "ビルドでモジュールが見つからない", date: key(shift(-3)),
        errorText: "Error: Cannot find module '@/components/Header'\n    at src/app/page.tsx:3:1",
        cause: "ファイル名の大文字・小文字が import と違っていた", fix: "import のパスをファイル名（components/Header.tsx）に合わせた" }),
      noteJson({ id: "r2", type: "dev", title: "開発ノートの一覧画面", date: key(shift(-2)),
        done: "一覧と検索を作った", decided: "並び順は日付の新しい順", remaining: "似たエラーの自動表示を作る", remainingDone: false }),
      noteJson({ id: "r3", type: "learn", title: "useSyncExternalStore の約束事", date: key(shift(-1)),
        body: "getSnapshot は毎回同じ値を返す。新しいオブジェクトを返すと、無限に再描画される。" }),
    ],
  });
  await openNotes(p, { notes, habit: dataFromPattern("✓✓−✓✓−○") });
  await p.viewport(1280);
  await p.eval(`__n.fill(__n.create(), "タイトル", "モジュールが見つからない")`);
  await p.eval(`__n.fill(__n.create(), "エラー文", ${JSON.stringify("Error: Cannot find module '@/lib/notes'\n    at hooks/useNotes.ts:5:1")})`);
  await p.waitFor(`!!__n.create().querySelector('section[aria-label="似たエラーの過去の記録"]')`, 3000);
  await sleep(150);
  await p.shot("readme-notes-desktop");
  await p.goto(BASE);
  await ready(p);
  await p.waitFor(`!!document.getElementById("resume-heading")`);
  await p.viewport(390);
  await sleep(150);
  await p.shot("readme-home-resume");
  await p.close();
});

// ---- 未実施の記録（ブラウザでは確認していない項目を明示する） ----
const NOT_RUN = [
  ["T15", "ブラウザ未実施（暦日差は Vitest で確認）"],
  ["T16", "ブラウザ未実施（うるう年は Vitest で確認）"],
  ["T17", "ブラウザ未実施（UTC と端末日付の差は Vitest の TZ 別実行で確認）"],
  ["T18", "ブラウザ未実施（DST は Vitest の TZ 別実行で確認）"],
  ["T05", "ブラウザ未実施（Vitest で確認）"],
  ["T06", "ブラウザ未実施（Vitest で確認）"],
  ["T07", "ブラウザ未実施（Vitest で確認）"],
  ["T08", "ブラウザ未実施（Vitest で確認）"],
  ["T09", "ブラウザ未実施（Vitest で確認）"],
  ["T10", "ブラウザ未実施（Vitest で確認）"],
  ["T11", "ブラウザ未実施（Vitest で確認）"],
  ["T27-VoiceOver", "未実施（読み上げソフトでの実機確認）"],
  ["T26-実機", "未実施（スマートフォン実機での操作確認）"],
  ["T33-公開URL", "未実施（公開URLでの実ネットワーク計測。デプロイ未承認のため）"],
  ["NT18", "未実施（iPhone 実機での確認。デプロイ後にご本人が操作）"],
];
for (const [id, detail] of NOT_RUN) {
  results.push({ id, pass: null, detail });
  console.log(`NOT_RUN ${id} ${detail}`);
}

const summary = {
  pass: results.filter((r) => r.pass === true).length,
  fail: results.filter((r) => r.pass === false).length,
  notRun: results.filter((r) => r.pass === null).length,
};
writeFileSync(`${SHOTS}/../results.json`, JSON.stringify({ summary, results }, null, 2));
console.log(`\n成功 ${summary.pass} / 失敗 ${summary.fail} / 未実施 ${summary.notRun}`);
process.exit(summary.fail ? 1 : 0);
