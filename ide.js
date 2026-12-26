const files = {
  "game.js": "",
  "style.css": "",
  "game.html": "",
};

const editor = document.getElementById("codeEditor");
const fileList = document.getElementById("fileList");
const editorTabs = document.getElementById("editorTabs");
const lineNumbers = document.getElementById("lineNumbers");
const consoleOutput = document.getElementById("consoleOutput");
const preview = document.getElementById("gamePreview");
const saveState = document.getElementById("saveState");
const previewStatus = document.getElementById("previewStatus");
const checkCount = document.getElementById("checkCount");
const languageTag = document.getElementById("languageTag");
const fileLanguage = document.getElementById("fileLanguage");
const filePath = document.getElementById("filePath");

let activeFile = null;
let saveTimer;

const fileInfo = {
  "game.js": { language: "JavaScript", short: "JavaScript" },
  "style.css": { language: "CSS", short: "CSS" },
  "game.html": { language: "HTML", short: "HTML" },
};

async function loadFiles() {
  await Promise.all(Object.keys(files).map(async (name) => {
    const saved = localStorage.getItem(`retro-lab:${name}`);
    if (saved !== null) {
      files[name] = saved;
      return;
    }
    const response = await fetch(name);
    if (!response.ok) throw new Error(`Не удалось загрузить ${name}: ${response.status}`);
    files[name] = await response.text();
  }));
  setActiveFile("game.js");
  renderLineNumbers();
  runProject();
}

function setActiveFile(name) {
  if (!Object.hasOwn(files, name)) return;
  if (activeFile) files[activeFile] = editor.value;
  activeFile = name;
  editor.value = files[name];
  fileList.querySelectorAll("[data-file]").forEach((button) => {
    button.classList.toggle("active", button.dataset.file === name);
  });
  editorTabs.querySelectorAll("[data-file]").forEach((button) => {
    button.classList.toggle("active", button.dataset.file === name);
  });
  languageTag.textContent = fileInfo[name].short;
  fileLanguage.textContent = fileInfo[name].language;
  filePath.textContent = `subway-runner / ${name}`;
  renderLineNumbers();
  updateCursorPosition();
}

function renderLineNumbers() {
  const lines = editor.value.split("\n").length;
  lineNumbers.textContent = Array.from({ length: lines }, (_, index) => index + 1).join("\n");
}

function updateCursorPosition() {
  const beforeCursor = editor.value.slice(0, editor.selectionStart);
  const line = beforeCursor.split("\n").length;
  const column = beforeCursor.length - beforeCursor.lastIndexOf("\n");
  document.getElementById("cursorPosition").textContent = `Строка ${line}, столбец ${column}`;
}

function inspectWad(buffer) {
  if (buffer.byteLength < 12) throw new Error("Файл слишком короткий для WAD");
  if (buffer.byteLength > 128 * 1024 * 1024) throw new Error("Размер WAD превышает лимит 128 МБ");

  const view = new DataView(buffer);
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
  if (magic !== "IWAD" && magic !== "PWAD") throw new Error("Файл не распознан как IWAD или PWAD");

  const lumpCount = view.getInt32(4, false);
  const directoryOffset = view.getInt32(8, false);
  if (lumpCount < 0 || lumpCount > 1_000_000) throw new Error("Некорректное количество WAD-записей");
  if (directoryOffset < 12 || directoryOffset + lumpCount * 16 > buffer.byteLength) {
    throw new Error("Таблица WAD-записей выходит за границы файла");
  }

  const maps = [];
  for (let index = 0; index < lumpCount; index++) {
    const entry = directoryOffset + index * 16;
    const offset = view.getInt32(entry, false);
    const size = view.getInt32(entry + 4, false);
    if (offset < 0 || size < 0 || offset + size > buffer.byteLength) {
      throw new Error(`Некорректные границы WAD-записи №${index + 1}`);
    }

    let name = "";
    for (let character = 0; character < 8; character++) {
      const code = view.getUint8(entry + 8 + character);
      if (code === 0) break;
      name += String.fromCharCode(code);
    }
    if (/^(E[1-4]M[1-9]|MAP\d\d)$/.test(name)) maps.push(name);
  }

  return { kind: magic, lumpCount, maps };
}

function saveFiles() {
  files[activeFile] = editor.value;
  Object.entries(files).forEach(([name, contents]) => {
    localStorage.setItem(`retro-lab:${name}`, contents);
  });
  saveState.textContent = "Все изменения сохранены";
  saveState.classList.remove("unsaved");
}

function appendConsole(message, type = "") {
  const row = document.createElement("div");
  row.className = `console-row ${type}`;
  const sign = document.createElement("span");
  sign.className = "console-sign";
  sign.textContent = type === "error" ? "×" : "›";
  const text = document.createElement("span");
  text.textContent = message;
  row.append(sign, text);
  consoleOutput.append(row);
  consoleOutput.scrollTop = consoleOutput.scrollHeight;
}

function validateProject() {
  const checks = [];
  try {
    new Function(files["game.js"]);
    checks.push("JavaScript: синтаксис без ошибок");
  } catch (error) {
    checks.push(`JavaScript: ${error.message}`);
    return { checks, error: true };
  }

  const parsedHtml = new DOMParser().parseFromString(files["game.html"], "text/html");
  if (parsedHtml.querySelector("parsererror")) {
    checks.push("HTML: ошибка разбора документа");
    return { checks, error: true };
  }
  if (!parsedHtml.querySelector("canvas")) {
    checks.push("HTML: предупреждение — на странице нет canvas");
  } else {
    checks.push("HTML: документ разобран, canvas найден");
  }
  return { checks, error: false };
}

function createPreviewDocument() {
  const html = files["game.html"];
  const style = files["style.css"].replace(/<\/style/gi, "<\\/style");
  const source = JSON.stringify(files["game.js"]).replace(/</g, "\\u003c");
  const base = new URL(".", window.location.href).href;
  const bridge = `
    <script>
      const report = (type, values) => parent.postMessage({
        source: "retro-lab",
        type,
        message: values.map(value => {
          if (value instanceof Error) return value.stack || value.message;
          if (typeof value === "object" && value !== null) {
            try { return JSON.stringify(value); } catch { return String(value); }
          }
          return String(value);
        }).join(" ")
      }, "*");
      ["log", "info", "warn"].forEach(method => {
        const original = console[method].bind(console);
        console[method] = (...values) => { original(...values); report("log", values); };
      });
      console.error = (...values) => report("error", values);
      addEventListener("error", event => report("error", [event.message]));
      addEventListener("unhandledrejection", event => report("error", [event.reason]));
    <\/script>`;
  const script = `<script>try { (0, eval)(${source}); } catch (error) { console.error(error); }<\/script>`;

  return html
    .replace(/<head([^>]*)>/i, `<head$1><base href="${base}"><style>${style}</style>${bridge}`)
    .replace(/<script\s+src=["']game\.js["']\s*><\/script>/i, script)
    .replace(/<link\s+rel=["']stylesheet["']\s+href=["']style\.css["']\s*\/?>/i, "");
}

function runProject(clear = true) {
  files[activeFile] = editor.value;
  saveFiles();
  const result = validateProject();
  checkCount.textContent = String(result.checks.length);
  if (clear) consoleOutput.replaceChildren();
  result.checks.forEach((check) => {
    const failed = check.includes("ошибка разбора") ||
      (check.startsWith("JavaScript:") && !check.includes("без ошибок"));
    const type = failed ? "error" : check.includes("предупреждение") ? "muted" : "success";
    appendConsole(check, type);
  });

  if (result.error) {
    previewStatus.className = "preview-status error";
    previewStatus.innerHTML = "<i></i> Ошибка проверки";
    return;
  }

  previewStatus.className = "preview-status running";
  previewStatus.innerHTML = "<i></i> Игра запущена";
  preview.srcdoc = createPreviewDocument();
}

fileList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-file]");
  if (button) setActiveFile(button.dataset.file);
});

editorTabs.addEventListener("click", (event) => {
  const button = event.target.closest("[data-file]");
  if (button) setActiveFile(button.dataset.file);
});

editor.addEventListener("input", () => {
  files[activeFile] = editor.value;
  renderLineNumbers();
  updateCursorPosition();
  saveState.textContent = "Есть несохранённые изменения";
  saveState.classList.add("unsaved");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveFiles, 700);
});
editor.addEventListener("scroll", () => { lineNumbers.scrollTop = editor.scrollTop; });
editor.addEventListener("click", updateCursorPosition);
editor.addEventListener("keyup", updateCursorPosition);
editor.addEventListener("keydown", (event) => {
  if (event.key === "Tab") {
    event.preventDefault();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    editor.setRangeText("  ", start, end, "end");
    editor.dispatchEvent(new Event("input", { bubbles: true }));
  }
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    runProject();
  }
});

document.getElementById("runButton").addEventListener("click", () => runProject());
document.getElementById("restartButton").addEventListener("click", () => runProject());
document.getElementById("saveButton").addEventListener("click", saveFiles);
document.getElementById("clearConsole").addEventListener("click", () => consoleOutput.replaceChildren());
document.getElementById("checksTab").addEventListener("click", () => {
  document.getElementById("runButton").focus();
  runProject();
});
document.getElementById("wadFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const status = document.getElementById("wadStatus");
  try {
    const result = inspectWad(await file.arrayBuffer());
    const mapSummary = result.maps.length ? `${result.maps.length} карт (${result.maps.slice(0, 4).join(", ")})` : "карты не найдены";
    status.textContent = `${file.name}: ${result.kind}, ${result.lumpCount} записей, ${mapSummary}`;
    appendConsole(`WAD проверен локально: ${result.kind}, ${result.lumpCount} записей, ${mapSummary}`, "success");
  } catch (error) {
    status.textContent = `Ошибка: ${error.message}`;
    appendConsole(`WAD не загружен: ${error.message}`, "error");
  } finally {
    event.target.value = "";
  }
});
window.addEventListener("message", (event) => {
  if (event.source !== preview.contentWindow || event.data?.source !== "retro-lab") return;
  appendConsole(event.data.message, event.data.type === "error" ? "error" : "");
  if (event.data.type === "error") {
    previewStatus.className = "preview-status error";
    previewStatus.innerHTML = "<i></i> Ошибка выполнения";
  }
});

loadFiles().catch((error) => {
  previewStatus.className = "preview-status error";
  previewStatus.innerHTML = "<i></i> Не удалось загрузить проект";
  appendConsole(error.message, "error");
});
