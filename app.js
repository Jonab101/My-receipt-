
/* =========================================================
   SMART RECEIPT EDITOR
   Application Engine — Version 1.5
   Original Preservation + Correction Records
   ========================================================= */

import {
  Canvas,
  FabricImage,
  FabricObject,
  IText,
  Textbox,
  Rect
} from "https://esm.sh/fabric@6.7.1";

import * as pdfjsLib from
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs";

FabricObject.customProperties = ["data"];

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";

/* =========================================================
   DOM ELEMENTS
   ========================================================= */

const $ = id => document.getElementById(id);

const fileInput = $("fileInput");
const uploadButton = $("uploadButton");
const emptyUploadButton = $("emptyUploadButton");

const emptyState = $("emptyState");
const documentStage = $("documentStage");
const editedCopyArea = $("editedCopyArea");

const documentName = $("documentName");
const documentInfo = $("documentInfo");
const canvasStatus = $("canvasStatus");

const propertyEmpty = $("propertyEmpty");
const propertyControls = $("propertyControls");

const elementText = $("elementText");
const fontFamily = $("fontFamily");
const fontSize = $("fontSize");
const textColor = $("textColor");
const backgroundColor = $("backgroundColor");
const textAlignment = $("textAlignment");

const scanButton = $("scanButton");
const downloadButton = $("downloadButton");
const zoomLevel = $("zoomLevel");

const MAX_CANVAS_WIDTH = 1100;
const MAX_CANVAS_HEIGHT = 1500;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

/* =========================================================
   APPLICATION STATE
   ========================================================= */

let editor = null;

let originalDocument = null;
let originalFileName = "";

let currentMode = "select";
let currentZoom = 1;

let selectedObject = null;
let documentLoaded = false;
let scanInProgress = false;

let ocrWorker = null;

let history = [];
let historyIndex = -1;
let historyTimer = null;
let restoringHistory = false;

let correctionPanel = null;
let analysedStyle = null;

/*
  Correction records are kept separately from the
  original receipt image.

  They are included below the receipt during export.
*/

let correctionRecords = [];

/* =========================================================
   BASIC HELPERS
   ========================================================= */

function updateStatus(message) {
  if (canvasStatus) {
    canvasStatus.textContent = message;
  }
}

function showToast(message) {
  let toast = document.querySelector(".toast");

  if (!toast) {
    toast = document.createElement("div");
    toast.className = "toast";
    document.body.appendChild(toast);
  }

  toast.textContent = message;

  clearTimeout(toast._timer);

  toast._timer = setTimeout(() => {
    toast.remove();
  }, 3500);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function normalizeColor(color) {
  if (
    typeof color === "string" &&
    /^#[0-9a-f]{6}$/i.test(color)
  ) {
    return color;
  }

  return "#222222";
}

function rgbToHex(r, g, b) {
  const hex = value =>
    Math.round(clamp(value, 0, 255))
      .toString(16)
      .padStart(2, "0");

  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

function safeText(value) {
  return String(value ?? "");
}

/* =========================================================
   INITIALISE EDITOR
   ========================================================= */

function initializeEditor() {
  if (editor) return;

  editor = new Canvas("editorCanvas", {
    width: 800,
    height: 1000,
    backgroundColor: "#ffffff",
    preserveObjectStacking: true,
    selection: true,
    uniformScaling: true
  });

  editor.on("selection:created", handleSelection);
  editor.on("selection:updated", handleSelection);
  editor.on("selection:cleared", clearSelection);

  editor.on("object:added", scheduleHistory);
  editor.on("object:modified", scheduleHistory);
  editor.on("object:removed", scheduleHistory);

  editor.on("mouse:down", handleCanvasClick);

  updateStatus("Editor ready");
}

/* =========================================================
   FILE UPLOAD
   ========================================================= */

uploadButton.addEventListener("click", () => {
  fileInput.click();
});

emptyUploadButton.addEventListener("click", () => {
  fileInput.click();
});

fileInput.addEventListener("change", async event => {
  const file = event.target.files[0];

  if (!file) return;

  if (!validateFile(file)) {
    fileInput.value = "";
    return;
  }

  try {
    showToast("Opening your document...");

    initializeEditor();

    let sourceCanvas;

    if (
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf")
    ) {
      sourceCanvas = await renderPDF(file);
    } else {
      sourceCanvas = await renderImage(file);
    }

    originalDocument = sourceCanvas;
    originalFileName = file.name;

    correctionRecords = [];

    await displayDocument(sourceCanvas);

    documentLoaded = true;

    documentName.textContent = file.name;

    documentInfo.textContent =
      `${sourceCanvas.width} × ${sourceCanvas.height} pixels`;

    emptyState.hidden = true;
    documentStage.hidden = false;
    editedCopyArea.hidden = false;

    scanButton.disabled = false;
    downloadButton.disabled = false;

    resetHistory();
    saveHistory();

    updateStatus("Document loaded successfully");

    showToast("Document uploaded successfully.");

  } catch (error) {
    console.error("Upload error:", error);
    showToast("Could not open this document. Try another file.");
  }

  fileInput.value = "";
});

function validateFile(file) {
  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ];

  const isPDF =
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf");

  if (!allowedTypes.includes(file.type) && !isPDF) {
    showToast("Please upload a JPG, PNG, WebP or PDF.");
    return false;
  }

  if (file.size > MAX_FILE_SIZE) {
    showToast("File is too large. Maximum size is 20MB.");
    return false;
  }

  return true;
}

/* =========================================================
   IMAGE PROCESSING
   ========================================================= */

async function renderImage(file) {
  const bitmap = await createImageBitmap(file);

  const scale = Math.min(
    1,
    MAX_CANVAS_WIDTH / bitmap.width,
    MAX_CANVAS_HEIGHT / bitmap.height
  );

  const output = document.createElement("canvas");

  output.width = Math.round(bitmap.width * scale);
  output.height = Math.round(bitmap.height * scale);

  const context = output.getContext("2d", {
    willReadFrequently: true
  });

  context.fillStyle = "#ffffff";

  context.fillRect(
    0,
    0,
    output.width,
    output.height
  );

  context.drawImage(
    bitmap,
    0,
    0,
    output.width,
    output.height
  );

  bitmap.close();

  return output;
}

/* =========================================================
   PDF PROCESSING
   ========================================================= */

async function renderPDF(file) {
  updateStatus("Reading PDF...");

  const bytes = await file.arrayBuffer();

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(bytes)
  }).promise;

  const page = await pdf.getPage(1);

  const viewport = page.getViewport({ scale: 2 });

  const scale = Math.min(
    1,
    MAX_CANVAS_WIDTH / viewport.width,
    MAX_CANVAS_HEIGHT / viewport.height
  );

  const finalViewport = page.getViewport({
    scale: 2 * scale
  });

  const output = document.createElement("canvas");

  output.width = Math.ceil(finalViewport.width);
  output.height = Math.ceil(finalViewport.height);

  const context = output.getContext("2d", {
    willReadFrequently: true
  });

  await page.render({
    canvas: output,
    canvasContext: context,
    viewport: finalViewport
  }).promise;

  if (pdf.numPages > 1) {
    showToast(
      "First PDF page loaded. Additional pages are not supported yet."
    );
  }

  return output;
}

/* =========================================================
   DISPLAY DOCUMENT
   ========================================================= */

async function displayDocument(sourceCanvas) {
  initializeEditor();

  editor.clear();

  editor.setDimensions({
    width: sourceCanvas.width,
    height: sourceCanvas.height
  });

  editor.backgroundColor = "#ffffff";

  const imageURL = sourceCanvas.toDataURL("image/png");

  const image = await FabricImage.fromURL(imageURL);

  image.set({
    left: 0,
    top: 0,
    selectable: false,
    evented: false,
    hoverCursor: "default"
  });

  editor.backgroundImage = image;

  currentZoom = Math.min(
    1,
    650 / sourceCanvas.width,
    850 / sourceCanvas.height
  );

  editor.setZoom(currentZoom);

  editor.setDimensions({
    width: sourceCanvas.width * currentZoom,
    height: sourceCanvas.height * currentZoom
  });

  editor.calcOffset();
  editor.renderAll();

  updateZoomLabel();
}

/* =========================================================
   OCR ENGINE
   ========================================================= */

scanButton.addEventListener("click", scanDocument);

async function scanDocument() {
  if (!originalDocument || scanInProgress) return;

  if (!window.Tesseract) {
    showToast("Text recognition library could not load.");
    return;
  }

  scanInProgress = true;
  scanButton.disabled = true;

  updateStatus("Scanning document...");
  showToast("Text recognition started.");

  try {
    if (!ocrWorker) {
      ocrWorker = await window.Tesseract.createWorker("eng");
    }

    editor.getObjects()
      .filter(object => object.data?.type === "ocr-region")
      .forEach(object => editor.remove(object));

    const result = await ocrWorker.recognize(
      originalDocument.toDataURL("image/png")
    );

    const words = result.data.words || [];

    const recognisedWords = words.filter(word => (
      word.text &&
      word.text.trim() &&
      word.confidence >= 40
    ));

    for (const word of recognisedWords) {
      const box = word.bbox;

      const width = box.x1 - box.x0;
      const height = box.y1 - box.y0;

      if (width <= 0 || height <= 0) continue;

      const region = new Rect({
        left: box.x0,
        top: box.y0,
        width,
        height,

        fill: "rgba(112,70,197,0.025)",
        stroke: "#9067dc",
        strokeWidth: 1,
        strokeDashArray: [4, 3],

        selectable: true,
        evented: true,

        hasControls: true,
        lockRotation: true,

        objectCaching: false,

        data: {
          type: "ocr-region",
          recognisedText: word.text,
          confidence: word.confidence
        }
      });

      editor.add(region);
    }

    editor.renderAll();

    saveHistory();

    updateStatus(
      `${recognisedWords.length} text regions recognised`
    );

    showToast(
      `Scan complete. ${recognisedWords.length} text regions found.`
    );

  } catch (error) {
    console.error("OCR error:", error);

    showToast("Scanning failed. Please try again.");
    updateStatus("Scanning failed");

  } finally {
    scanInProgress = false;
    scanButton.disabled = false;
  }
}

/* =========================================================
   AUTOMATIC TEXT APPEARANCE ANALYSIS
   ========================================================= */

function analyseTextStyle(region) {
  const fallback = {
    fontFamily: "Arial",
    fontSize: clamp(region.height * 0.92, 8, 90),
    fontWeight: "normal",
    textColor: "#222222",
    backgroundColor: "#ffffff",
    alignment: "left",
    inkDensity: 0
  };

  if (!originalDocument) return fallback;

  const context = originalDocument.getContext("2d", {
    willReadFrequently: true
  });

  const x = clamp(
    Math.floor(region.left),
    0,
    originalDocument.width - 1
  );

  const y = clamp(
    Math.floor(region.top),
    0,
    originalDocument.height - 1
  );

  const width = clamp(
    Math.ceil(region.width),
    1,
    originalDocument.width - x
  );

  const height = clamp(
    Math.ceil(region.height),
    1,
    originalDocument.height - y
  );

  if (width < 2 || height < 2) return fallback;

  let pixels;

  try {
    pixels = context.getImageData(
      x,
      y,
      width,
      height
    ).data;
  } catch (error) {
    console.warn("Could not analyse image pixels:", error);
    return fallback;
  }

  const borderSamples = [];

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const border =
        px < 2 ||
        py < 2 ||
        px >= width - 2 ||
        py >= height - 2;

      if (!border) continue;

      const index = (py * width + px) * 4;

      borderSamples.push([
        pixels[index],
        pixels[index + 1],
        pixels[index + 2]
      ]);
    }
  }

  const averageChannel = (samples, channel) => {
    if (!samples.length) return 255;

    return samples.reduce(
      (sum, sample) => sum + sample[channel],
      0
    ) / samples.length;
  };

  const bgR = averageChannel(borderSamples, 0);
  const bgG = averageChannel(borderSamples, 1);
  const bgB = averageChannel(borderSamples, 2);

  const backgroundBrightness =
    (bgR + bgG + bgB) / 3;

  const estimatedBackground =
    rgbToHex(bgR, bgG, bgB);

  let inkPixels = 0;

  let totalInkR = 0;
  let totalInkG = 0;
  let totalInkB = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    const brightness = (r + g + b) / 3;

    if (brightness < backgroundBrightness - 35) {
      inkPixels++;

      totalInkR += r;
      totalInkG += g;
      totalInkB += b;
    }
  }

  const totalPixels = width * height;

  const inkDensity =
    inkPixels / Math.max(totalPixels, 1);

  let estimatedTextColour = "#222222";

  if (inkPixels > 0) {
    estimatedTextColour = rgbToHex(
      totalInkR / inkPixels,
      totalInkG / inkPixels,
      totalInkB / inkPixels
    );
  }

  return {
    fontFamily: "Arial",
    fontSize: clamp(region.height * 0.92, 8, 90),
    fontWeight: inkDensity >= 0.19 ? "bold" : "normal",
    textColor: estimatedTextColour,
    backgroundColor: estimatedBackground,
    alignment: "left",
    inkDensity
  };
}

/* =========================================================
   SELECTION SYSTEM
   ========================================================= */

function handleSelection(event) {
  const object = event.selected?.[0];

  if (!object) return;

  selectedObject = object;

  propertyEmpty.hidden = true;
  propertyControls.hidden = false;

  createCorrectionPanel();

  const type = object.data?.type;

  if (type === "ocr-region") {
    showOCRProperties(object);
    return;
  }

  correctionPanel.style.display = "none";

  elementText.readOnly = false;

  fontFamily.disabled = false;
  fontSize.disabled = false;
  textColor.disabled = false;
  backgroundColor.disabled = false;
  textAlignment.disabled = false;

  loadObjectProperties(object);
}

function clearSelection() {
  selectedObject = null;
  analysedStyle = null;

  propertyEmpty.hidden = false;
  propertyControls.hidden = true;

  if (correctionPanel) {
    correctionPanel.style.display = "none";
  }
}

/* =========================================================
   CORRECTION PANEL
   ========================================================= */

function createCorrectionPanel() {
  if (correctionPanel) return;

  correctionPanel = document.createElement("div");

  correctionPanel.id = "correctionPanel";

  correctionPanel.style.cssText = `
    margin-top:18px;
    padding:15px;
    border:1px solid #d9c9f5;
    border-radius:12px;
    background:#faf7ff;
    display:none;
  `;

  correctionPanel.innerHTML = `
    <h3 style="
      margin:0 0 8px;
      color:#542078;
      font-size:16px;
    ">
      Record Text Correction
    </h3>

    <p style="
      font-size:12px;
      color:#666;
      line-height:1.5;
    ">
      Enter the corrected wording. The original receipt
      remains unchanged. Your correction will appear
      separately below the receipt in the exported copy.
    </p>

    <label style="
      display:block;
      margin:12px 0 5px;
      font-size:13px;
    ">
      Original recognised text
    </label>

    <input
      id="originalRecognisedText"
      readonly
      style="
        width:100%;
        padding:10px;
        border:1px solid #ddd;
        border-radius:7px;
        background:#eee;
        box-sizing:border-box;
      "
    >

    <label style="
      display:block;
      margin:12px 0 5px;
      font-size:13px;
    ">
      Corrected text
    </label>

    <textarea
      id="correctionInput"
      rows="3"
      placeholder="Type your corrected text..."
      style="
        width:100%;
        padding:10px;
        border:1px solid #ccc;
        border-radius:7px;
        resize:vertical;
        box-sizing:border-box;
      "
    ></textarea>

    <div id="styleEstimate" style="
      margin-top:10px;
      padding:10px;
      background:#f0eafa;
      border-radius:8px;
      font-size:12px;
      color:#542078;
      line-height:1.6;
    ">
      Text appearance will be analysed automatically.
    </div>

    <button
      id="addCorrectionButton"
      type="button"
      style="
        width:100%;
        padding:12px;
        margin-top:12px;
        background:#542078;
        color:white;
        border:0;
        border-radius:8px;
        font-weight:bold;
        cursor:pointer;
      "
    >
      Save Correction Record
    </button>
  `;

  propertyControls.appendChild(correctionPanel);

  $("addCorrectionButton").addEventListener(
    "click",
    addCorrection
  );
}

/* =========================================================
   SHOW SELECTED OCR PROPERTIES
   ========================================================= */

function showOCRProperties(region) {
  analysedStyle = analyseTextStyle(region);

  elementText.value =
    region.data.recognisedText || "";

  elementText.readOnly = true;

  fontFamily.disabled = true;
  fontSize.disabled = true;
  textColor.disabled = true;
  backgroundColor.disabled = true;
  textAlignment.disabled = true;

  $("originalRecognisedText").value =
    region.data.recognisedText || "";

  $("correctionInput").value = "";

  const style = analysedStyle;

  $("styleEstimate").textContent =
    `Appearance estimate: ${Math.round(style.fontSize)} px, ` +
    `${style.fontWeight}, ${style.textColor.toUpperCase()} text. ` +
    `Estimated background: ${style.backgroundColor.toUpperCase()}. ` +
    `Font family is estimated because an image does not contain font metadata.`;

  correctionPanel.style.display = "block";
}

/* =========================================================
   SAVE CORRECTION RECORD
   ========================================================= */

function addCorrection() {
  if (
    !selectedObject ||
    selectedObject.data?.type !== "ocr-region"
  ) {
    showToast("Please select recognised text first.");
    return;
  }

  const originalText =
    selectedObject.data.recognisedText || "";

  const correctedText =
    $("correctionInput").value.trim();

  if (!correctedText) {
    showToast("Please enter the corrected text.");
    return;
  }

  const style = analyseTextStyle(selectedObject);

  correctionRecords.push({
    originalText,
    correctedText,
    fontFamily: style.fontFamily,
    fontSize: Math.round(style.fontSize),
    fontWeight: style.fontWeight,
    textColor: style.textColor,
    backgroundColor: style.backgroundColor,
    createdAt: new Date().toLocaleString()
  });

  correctionPanel.style.display = "none";

  editor.discardActiveObject();
  editor.renderAll();

  clearSelection();

  updateStatus(
    `${correctionRecords.length} correction record(s) saved`
  );

  showToast("Correction record saved below the receipt.");

  saveHistory();
}

/* =========================================================
   OBJECT PROPERTIES
   ========================================================= */

function loadObjectProperties(object) {
  if (!object) return;

  elementText.value = object.text || "";

  fontFamily.value =
    object.fontFamily || "Arial";

  fontSize.value =
    object.fontSize || 16;

  textColor.value =
    normalizeColor(object.fill);

  backgroundColor.value =
    normalizeColor(object.backgroundColor);

  textAlignment.value =
    object.textAlign || "left";

  $("textColorValue").textContent =
    textColor.value.toUpperCase();

  $("backgroundColorValue").textContent =
    backgroundColor.value.toUpperCase();
}

/* =========================================================
   PROPERTY EDITING
   ========================================================= */

elementText.addEventListener("input", () => {
  if (!isEditableAnnotation()) return;

  selectedObject.set("text", elementText.value);

  editor.renderAll();
  scheduleHistory();
});

fontFamily.addEventListener("change", () => {
  if (!isEditableAnnotation()) return;

  selectedObject.set("fontFamily", fontFamily.value);

  editor.renderAll();
  saveHistory();
});

fontSize.addEventListener("change", () => {
  if (!isEditableAnnotation()) return;

  const value = Math.max(
    1,
    Math.min(200, Number(fontSize.value) || 16)
  );

  selectedObject.set("fontSize", value);

  editor.renderAll();
  saveHistory();
});

textColor.addEventListener("input", () => {
  if (!isEditableAnnotation()) return;

  selectedObject.set("fill", textColor.value);

  $("textColorValue").textContent =
    textColor.value.toUpperCase();

  editor.renderAll();
  scheduleHistory();
});

backgroundColor.addEventListener("input", () => {
  if (!isEditableAnnotation()) return;

  selectedObject.set(
    "backgroundColor",
    backgroundColor.value
  );

  $("backgroundColorValue").textContent =
    backgroundColor.value.toUpperCase();

  editor.renderAll();
  scheduleHistory();
});

textAlignment.addEventListener("change", () => {
  if (!isEditableAnnotation()) return;

  selectedObject.set("textAlign", textAlignment.value);

  editor.renderAll();
  saveHistory();
});

function isEditableAnnotation() {
  return (
    selectedObject &&
    selectedObject.data?.type === "annotation"
  );
}

/* =========================================================
   TOOL MODES
   ========================================================= */

function setMode(mode) {
  currentMode = mode;

  editor.discardActiveObject();

  editor.selection = mode === "select";

  editor.forEachObject(object => {
    object.evented = true;
  });

  editor.renderAll();

  document.querySelectorAll(".tool-button").forEach(button => {
    button.classList.remove("active");
  });

  const activeButtons = {
    select: "selectTool",
    text: "textTool",
    redact: "redactTool"
  };

  $(activeButtons[mode])?.classList.add("active");

  updateStatus(
    mode === "select"
      ? "Selection mode"
      : mode === "text"
        ? "Annotation mode"
        : "Redaction mode"
  );
}

$("selectTool").addEventListener("click", () => {
  setMode("select");
});

$("textTool").addEventListener("click", () => {
  setMode("text");
  showToast("Tap the document to add an annotation.");
});

$("redactTool").addEventListener("click", () => {
  setMode("redact");
  showToast("Select an OCR region to redact it.");
});

/* =========================================================
   CANVAS INTERACTIONS
   ========================================================= */

function handleCanvasClick(event) {
  if (!documentLoaded) return;

  const pointer = editor.getScenePoint(event.e);

  if (currentMode === "text") {
    addAnnotation(pointer.x, pointer.y);
  }

  if (currentMode === "redact") {
    const target = event.target;

    if (target?.data?.type === "ocr-region") {
      redactRegion(target);
    }
  }
}

/* =========================================================
   ADD ANNOTATION
   ========================================================= */

function addAnnotation(x, y) {
  const annotation = new IText(
    "Annotation",
    {
      left: x,
      top: y,

      fontFamily: "Arial",
      fontSize: 20,

      fill: "#333333",

      backgroundColor: "rgba(255,255,255,0.92)",

      editable: true,

      selectable: true,
      evented: true,

      padding: 4,

      data: {
        type: "annotation"
      }
    }
  );

  editor.add(annotation);

  editor.setActiveObject(annotation);

  annotation.enterEditing();

  editor.renderAll();

  setMode("select");

  loadObjectProperties(annotation);

  saveHistory();
}

/* =========================================================
   REDACTION
   ========================================================= */

function redactRegion(region) {
  const rectangle = new Rect({
    left: region.left,
    top: region.top,

    width: region.getScaledWidth(),
    height: region.getScaledHeight(),

    fill: "#000000",
    stroke: "#000000",

    selectable: true,
    evented: true,

    data: {
      type: "redaction",
      originalText: region.data?.recognisedText || ""
    }
  });

  editor.add(rectangle);

  editor.setActiveObject(rectangle);

  editor.remove(region);

  editor.renderAll();

  saveHistory();

  setMode("select");

  showToast("Selected text region redacted.");
}

/* =========================================================
   ZOOM CONTROLS
   ========================================================= */

$("zoomIn").addEventListener("click", () => {
  currentZoom = Math.min(3, currentZoom + 0.1);
  applyZoom();
});

$("zoomOut").addEventListener("click", () => {
  currentZoom = Math.max(0.2, currentZoom - 0.1);
  applyZoom();
});

function applyZoom() {
  if (!editor || !originalDocument) return;

  editor.setZoom(currentZoom);

  editor.setDimensions({
    width: originalDocument.width * currentZoom,
    height: originalDocument.height * currentZoom
  });

  editor.calcOffset();
  editor.renderAll();

  updateZoomLabel();
}

function updateZoomLabel() {
  zoomLevel.textContent =
    `${Math.round(currentZoom * 100)}%`;
}

/* =========================================================
   ROTATION
   ========================================================= */

$("rotateButton").addEventListener("click", async () => {
  if (!originalDocument) return;

  const rotated = document.createElement("canvas");

  rotated.width = originalDocument.height;
  rotated.height = originalDocument.width;

  const context = rotated.getContext("2d", {
    willReadFrequently: true
  });

  context.translate(
    rotated.width / 2,
    rotated.height / 2
  );

  context.rotate(Math.PI / 2);

  context.drawImage(
    originalDocument,
    -originalDocument.width / 2,
    -originalDocument.height / 2
  );

  originalDocument = rotated;

  await displayDocument(rotated);

  resetHistory();
  saveHistory();

  updateStatus("Document rotated.");
});

/* =========================================================
   UNDO AND REDO
   ========================================================= */

function scheduleHistory() {
  if (restoringHistory) return;

  clearTimeout(historyTimer);

  historyTimer = setTimeout(saveHistory, 450);
}

function resetHistory() {
  history = [];
  historyIndex = -1;
}

function saveHistory() {
  if (!editor || restoringHistory) return;

  try {
    const state = JSON.stringify(editor.toJSON());

    if (history[historyIndex] === state) return;

    history = history.slice(0, historyIndex + 1);

    history.push(state);

    if (history.length > 30) {
      history.shift();
    }

    historyIndex = history.length - 1;

  } catch (error) {
    console.error("History error:", error);
  }
}

async function restoreHistory(index) {
  if (index < 0 || index >= history.length) return;

  restoringHistory = true;

  try {
    await editor.loadFromJSON(
      JSON.parse(history[index])
    );

    historyIndex = index;

    editor.renderAll();

    clearSelection();

  } catch (error) {
    console.error("Undo/redo error:", error);

  } finally {
    restoringHistory = false;
  }
}

$("undoButton").addEventListener("click", () => {
  if (historyIndex > 0) {
    restoreHistory(historyIndex - 1);
  }
});

$("redoButton").addEventListener("click", () => {
  if (historyIndex < history.length - 1) {
    restoreHistory(historyIndex + 1);
  }
});

/* =========================================================
   EXPORT DOCUMENT CANVAS
   ========================================================= */

function createDocumentExportCanvas() {
  if (!editor || !originalDocument) {
    throw new Error("No document loaded.");
  }

  const originalZoom = currentZoom;

  const ocrRegions = editor.getObjects().filter(
    object => object.data?.type === "ocr-region"
  );

  let output;

  try {
    ocrRegions.forEach(region => editor.remove(region));

    editor.discardActiveObject();

    editor.setZoom(1);

    editor.setDimensions({
      width: originalDocument.width,
      height: originalDocument.height
    });

    editor.calcOffset();
    editor.renderAll();

    const rendered = editor.toCanvasElement({
      multiplier: 1
    });

    output = document.createElement("canvas");

    output.width = originalDocument.width;
    output.height = originalDocument.height;

    const context = output.getContext("2d");

    context.fillStyle = "#ffffff";

    context.fillRect(
      0,
      0,
      output.width,
      output.height
    );

    context.drawImage(
      rendered,
      0,
      0,
      output.width,
      output.height
    );

  } finally {
    ocrRegions.forEach(region => {
      if (!editor.getObjects().includes(region)) {
        editor.add(region);
      }
    });

    currentZoom = originalZoom;

    editor.setZoom(currentZoom);

    editor.setDimensions({
      width: originalDocument.width * currentZoom,
      height: originalDocument.height * currentZoom
    });

    editor.calcOffset();
    editor.renderAll();
  }

  return output;
}

/* =========================================================
   EDITED COPY COMPOSITION
   ========================================================= */

function createExportCanvas() {
  const source = createDocumentExportCanvas();

  const gap = 65;
  const bottomPadding = 45;

  const headingHeight = 55;
  const recordHeadingHeight = 55;

  const recordLineHeight = 24;
  const recordPadding = 20;

  const recordWidth = source.width - 80;

  const scale = Math.min(1, recordWidth / 700);

  const fontSize = Math.max(12, 15 * scale);
  const smallFontSize = Math.max(10, 12 * scale);

  const recordsHeight = correctionRecords.length
    ? recordHeadingHeight +
      correctionRecords.reduce((total, record) => {
        const originalLines = wrapText(
          record.originalText,
          65
        );

        const correctedLines = wrapText(
          record.correctedText,
          65
        );

        return total +
          recordPadding +
          28 +
          originalLines.length * recordLineHeight +
          12 +
          correctedLines.length * recordLineHeight +
          12;
      }, 0)
    : 0;

  const finalHeight =
    source.height +
    gap +
    headingHeight +
    recordsHeight +
    bottomPadding;

  const finalCanvas = document.createElement("canvas");

  finalCanvas.width = source.width;
  finalCanvas.height = finalHeight;

  const context = finalCanvas.getContext("2d");

  context.fillStyle = "#ffffff";

  context.fillRect(
    0,
    0,
    finalCanvas.width,
    finalCanvas.height
  );

  // The receipt remains above the correction section.
  context.drawImage(source, 0, 0);

  let y = source.height + gap;

  context.fillStyle = "#777184";
  context.fillRect(
    source.width * 0.25,
    y,
    source.width * 0.5,
    1
  );

  y += 30;

  context.fillStyle = "#542078";
  context.font = `bold ${fontSize}px Arial`;
  context.textAlign = "center";

  context.fillText(
    "EDITED COPY",
    source.width / 2,
    y
  );

  y += 35;

  if (correctionRecords.length) {
    context.textAlign = "left";

    context.fillStyle = "#542078";
    context.font = `bold ${fontSize}px Arial`;

    context.fillText(
      "CORRECTION RECORD",
      40,
      y
    );

    y += 25;

    correctionRecords.forEach((record, index) => {
      y += recordPadding;

      context.fillStyle = "#e6e0ef";
      context.fillRect(
        40,
        y - 16,
        source.width - 80,
        1
      );

      context.fillStyle = "#542078";
      context.font = `bold ${smallFontSize}px Arial`;

      context.fillText(
        `Correction ${index + 1}`,
        40,
        y
      );

      y += 25;

      context.fillStyle = "#555555";
      context.font = `${smallFontSize}px Arial`;

      context.fillText(
        "Original recognised text:",
        40,
        y
      );

      y += 20;

      context.fillStyle = "#333333";
      context.font = `${smallFontSize}px Arial`;

      const originalLines = wrapText(
        record.originalText,
        65
      );

      originalLines.forEach(line => {
        context.fillText(line, 40, y);
        y += recordLineHeight;
      });

      y += 5;

      context.fillStyle = "#555555";
      context.font = `${smallFontSize}px Arial`;

      context.fillText(
        "Corrected text:",
        40,
        y
      );

      y += 20;

      context.fillStyle = "#542078";
      context.font = `bold ${smallFontSize}px Arial`;

      const correctedLines = wrapText(
        record.correctedText,
        65
      );

      correctedLines.forEach(line => {
        context.fillText(line, 40, y);
        y += recordLineHeight;
      });

      y += 5;

      context.fillStyle = "#777777";
      context.font = `${Math.max(9, smallFontSize - 2)}px Arial`;

      context.fillText(
        `Recorded: ${record.createdAt}`,
        40,
        y
      );

      y += 10;
    });
  }

  return finalCanvas;
}

/* =========================================================
   TEXT WRAPPING
   ========================================================= */

function wrapText(text, maxCharacters = 65) {
  const words = safeText(text).split(/\s+/);

  const lines = [];
  let line = "";

  words.forEach(word => {
    const test = line ? `${line} ${word}` : word;

    if (test.length > maxCharacters && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  });

  if (line) {
    lines.push(line);
  }

  return lines.length ? lines : [""];
}

/* =========================================================
   DOWNLOAD HELPERS
   ========================================================= */

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = name;

  document.body.appendChild(link);

  link.click();

  link.remove();

  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function getExportName(extension) {
  const name = originalFileName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9_-]/gi, "_");

  return `${name}_edited_copy.${extension}`;
}

/* =========================================================
   PNG EXPORT
   ========================================================= */

downloadButton.addEventListener("click", async () => {
  if (!documentLoaded) return;

  try {
    updateStatus("Preparing edited copy...");

    const canvas = createExportCanvas();

    const blob = await new Promise(resolve => {
      canvas.toBlob(resolve, "image/png");
    });

    if (!blob) {
      throw new Error("Export failed.");
    }

    downloadBlob(
      blob,
      getExportName("png")
    );

    updateStatus("PNG exported.");

    showToast("Edited copy exported successfully.");

  } catch (error) {
    console.error("Export error:", error);
    showToast("Could not export document.");
  }
});

/* =========================================================
   PDF EXPORT
   ========================================================= */

const pdfExportButton = document.createElement("button");

pdfExportButton.className = "secondary-button";

pdfExportButton.innerHTML =
  '<i data-lucide="file-pdf"></i> Export as PDF';

pdfExportButton.addEventListener("click", exportPDF);

downloadButton.insertAdjacentElement(
  "afterend",
  pdfExportButton
);

async function exportPDF() {
  if (!window.PDFLib || !documentLoaded) {
    showToast("PDF export library is unavailable.");
    return;
  }

  try {
    showToast("Preparing PDF...");

    const outputCanvas = createExportCanvas();

    const pngBlob = await new Promise(resolve => {
      outputCanvas.toBlob(resolve, "image/png");
    });

    if (!pngBlob) {
      throw new Error("Could not create PDF image.");
    }

    const pngBytes = new Uint8Array(
      await pngBlob.arrayBuffer()
    );

    const pdf = await PDFLib.PDFDocument.create();

    const image = await pdf.embedPng(pngBytes);

    const page = pdf.addPage([
      image.width,
      image.height
    ]);

    page.drawImage(image, {
      x: 0,
      y: 0,
      width: image.width,
      height: image.height
    });

    const pdfBytes = await pdf.save();

    downloadBlob(
      new Blob([pdfBytes], {
        type: "application/pdf"
      }),
      getExportName("pdf")
    );

    updateStatus("PDF exported.");

    showToast("PDF export completed.");

  } catch (error) {
    console.error("PDF export error:", error);
    showToast("PDF export failed.");
  }
}

/* =========================================================
   MOBILE MENU
   ========================================================= */

$("menuToggle").addEventListener("click", () => {
  $("sidebar").classList.toggle("open");
});

document.addEventListener("click", event => {
  const side = $("sidebar");
  const menu = $("menuToggle");

  if (
    window.innerWidth <= 760 &&
    side.classList.contains("open") &&
    !side.contains(event.target) &&
    !menu.contains(event.target)
  ) {
    side.classList.remove("open");
  }
});

/* =========================================================
   NAVIGATION
   ========================================================= */

document.querySelectorAll(".nav-item").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach(item => {
      item.classList.remove("active");
    });

    button.classList.add("active");

    if (button.dataset.tab === "documents") {
      showToast(
        "Document library will be added in a future release."
      );
    }

    if (button.dataset.tab === "editor") {
      showToast("Editor workspace opened.");
    }

    $("sidebar").classList.remove("open");
  });
});

/* =========================================================
   START APPLICATION
   ========================================================= */

initializeEditor();

createCorrectionPanel();

if (window.lucide) {
  window.lucide.createIcons();
}

updateStatus("Ready to upload a document.");

console.log(
  "Smart Receipt Editor Version 1.5 initialized."
);
