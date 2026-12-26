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
const nesCanvas = document.getElementById("nesScreen");
const nesContext = nesCanvas.getContext("2d");
const saveState = document.getElementById("saveState");
const previewStatus = document.getElementById("previewStatus");
const checkCount = document.getElementById("checkCount");
const languageTag = document.getElementById("languageTag");
const fileLanguage = document.getElementById("fileLanguage");
const filePath = document.getElementById("filePath");

let activeFile = null;
let saveTimer;
let nesCore = null;
let nesFrameHandle = 0;
let nesPreviousTime = null;
let nesFrameAccumulator = 0;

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

  const lumpCount = view.getInt32(4, true);
  const directoryOffset = view.getInt32(8, true);
  if (lumpCount < 0 || lumpCount > 1_000_000) throw new Error("Некорректное количество WAD-записей");
  if (directoryOffset < 12 || directoryOffset + lumpCount * 16 > buffer.byteLength) {
    throw new Error("Таблица WAD-записей выходит за границы файла");
  }

  const maps = [];
  for (let index = 0; index < lumpCount; index++) {
    const entry = directoryOffset + index * 16;
    const offset = view.getInt32(entry, true);
    const size = view.getInt32(entry + 4, true);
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

function setPreviewStatus(message, state = "") {
  previewStatus.className = `preview-status ${state}`.trim();
  previewStatus.replaceChildren(document.createElement("i"), document.createTextNode(` ${message}`));
}

function stopNes() {
  if (nesFrameHandle) cancelAnimationFrame(nesFrameHandle);
  nesFrameHandle = 0;
  nesCore = null;
  nesPreviousTime = null;
  nesFrameAccumulator = 0;
  nesCanvas.hidden = true;
  preview.hidden = false;
  document.getElementById("screenResolution").textContent = "128 × 160";
  document.getElementById("stageDescription").textContent = "Изолированное окно предпросмотра";
  document.getElementById("stageControls").innerHTML = "← → движение <b>↑</b> прыжок";
}

function renderNesFrame(frameBuffer) {
  const image = nesContext.createImageData(256, 240);
  for (let index = 0; index < frameBuffer.length; index++) {
    const pixel = frameBuffer[index];
    const offset = index * 4;
    image.data[offset] = (pixel >>> 16) & 0xff;
    image.data[offset + 1] = (pixel >>> 8) & 0xff;
    image.data[offset + 2] = pixel & 0xff;
    image.data[offset + 3] = 0xff;
  }
  nesContext.putImageData(image, 0, 0);
}

function animateNes(timestamp) {
  if (!nesCore) return;
  if (nesPreviousTime === null) nesPreviousTime = timestamp;
  nesFrameAccumulator += Math.min(timestamp - nesPreviousTime, 200);
  nesPreviousTime = timestamp;
  let frames = 0;
  try {
    while (nesFrameAccumulator >= 1000 / 60 && frames < 4) {
      nesCore.frame();
      nesFrameAccumulator -= 1000 / 60;
      frames++;
    }
  } catch (error) {
    stopNes();
    setPreviewStatus("Ошибка эмуляции", "error");
    appendConsole(`Ошибка NES: ${error.message}`, "error");
    return;
  }
  nesFrameHandle = requestAnimationFrame(animateNes);
}

async function loadNesRom(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length < 16 || bytes[0] !== 0x4e || bytes[1] !== 0x45 || bytes[2] !== 0x53 || bytes[3] !== 0x1a) {
    throw new Error("Файл не распознан как iNES ROM");
  }
  if (!window.jsnes?.NES || !window.jsnes?.Controller) {
    throw new Error("Эмулятор NES не загружен");
  }

  const mapper = (bytes[6] >>> 4) | (bytes[7] & 0xf0);
  const nextCore = new window.jsnes.NES({
    emulateSound: false,
    onFrame: renderNesFrame,
  });
  nextCore.loadROM(bytes);

  stopNes();
  nesCore = nextCore;
  preview.hidden = true;
  nesCanvas.hidden = false;
  document.getElementById("screenResolution").textContent = "256 × 240";
  document.getElementById("stageDescription").textContent = `Эмулятор NES · Mapper ${mapper}`;
  document.getElementById("stageControls").textContent = "Стрелки — движение · X/Z — A/B · Enter — Start";
  setPreviewStatus("NES запущен", "running");
  appendConsole(`Загружен ${file.name}: Mapper ${mapper}, ${bytes.length.toLocaleString("ru-RU")} байт`, "success");
  nesFrameHandle = requestAnimationFrame(animateNes);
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
  stopNes();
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
    setPreviewStatus("Ошибка проверки", "error");
    return;
  }

  setPreviewStatus("Игра запущена", "running");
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
document.getElementById("restartButton").addEventListener("click", () => {
  if (nesCore) nesCore.reloadROM();
  else runProject();
});
document.getElementById("openRomButton").addEventListener("click", () => {
  document.getElementById("nesRomFile").click();
});
document.getElementById("nesRomFile").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    await loadNesRom(file);
  } catch (error) {
    setPreviewStatus("Ошибка загрузки ROM", "error");
    appendConsole(`ROM не загружен: ${error.message}`, "error");
  } finally {
    event.target.value = "";
  }
});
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
const nesKeys = {
  ArrowUp: "BUTTON_UP",
  ArrowDown: "BUTTON_DOWN",
  ArrowLeft: "BUTTON_LEFT",
  ArrowRight: "BUTTON_RIGHT",
  x: "BUTTON_A",
  X: "BUTTON_A",
  z: "BUTTON_B",
  Z: "BUTTON_B",
  Enter: "BUTTON_START",
  Shift: "BUTTON_SELECT",
};
document.addEventListener("keydown", (event) => {
  if (!nesCore || !nesKeys[event.key]) return;
  event.preventDefault();
  nesCore.buttonDown(1, window.jsnes.Controller[nesKeys[event.key]]);
});
document.addEventListener("keyup", (event) => {
  if (!nesCore || !nesKeys[event.key]) return;
  event.preventDefault();
  nesCore.buttonUp(1, window.jsnes.Controller[nesKeys[event.key]]);
});
window.addEventListener("blur", () => {
  if (!nesCore) return;
  Object.values(nesKeys).forEach((name) => nesCore.buttonUp(1, window.jsnes.Controller[name]));
});
window.addEventListener("message", (event) => {
  if (event.source !== preview.contentWindow || event.data?.source !== "retro-lab") return;
  appendConsole(event.data.message, event.data.type === "error" ? "error" : "");
  if (event.data.type === "error") {
    setPreviewStatus("Ошибка выполнения", "error");
  }
});

loadFiles().catch((error) => {
  setPreviewStatus("Не удалось загрузить проект", "error");
  appendConsole(error.message, "error");
});
