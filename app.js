
/* =========================================================
   SMART RECEIPT EDITOR
   Application Engine — Version 1.2
   Same-Position Correction Edition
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

const MAX_CANVAS_WIDTH = 1100;
const MAX_CANVAS_HEIGHT = 1500;
const MAX_FILE_SIZE = 20 * 1024 * 1024;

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

    if (file.type === "application/pdf") {
      sourceCanvas = await renderPDF(file);
    } else {
      sourceCanvas = await renderImage(file);
    }

    originalDocument = sourceCanvas;
    originalFileName = file.name;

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

  if (!allowedTypes.includes(file.type)) {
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

  const context = output.getContext("2d");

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

  const context = output.getContext("2d");

  await page.render({
    canvas: output,
    canvasContext: context,
    viewport: finalViewport
  }).promise;

  if (pdf.numPages > 1) {
    showToast(
      "First PDF page loaded. Additional pages will be supported later."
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

  editor.renderAll();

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
      ocrWorker = await Tesseract.createWorker("eng");
    }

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

        fill: "rgba(112,70,197,0.035)",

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
   SAME-POSITION CORRECTION PANEL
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
      Replace Selected Text
    </h3>

    <p style="
      font-size:12px;
      color:#666;
      line-height:1.5;
    ">
      Enter your replacement below. It will appear over
      the selected text in the same position on the edited copy.
    </p>

    <label style="
      display:block;
      margin:12px 0 5px;
      font-size:13px;
    ">
      Recognised text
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
      Replacement text
    </label>

    <textarea
      id="correctionInput"
      rows="3"
      placeholder="Type your replacement here..."
      style="
        width:100%;
        padding:10px;
        border:1px solid #ccc;
        border-radius:7px;
        resize:vertical;
        box-sizing:border-box;
      "
    ></textarea>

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
      Place Replacement Here
    </button>

    <p style="
      font-size:11px;
      color:#777;
      margin-bottom:0;
      line-height:1.5;
    ">
      The original file remains unchanged. The exported
      document is labelled EDITED COPY below.
    </p>
  `;

  propertyControls.appendChild(correctionPanel);

  $("addCorrectionButton").addEventListener(
    "click",
    addCorrection
  );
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

    elementText.value =
      object.data.recognisedText || "";

    elementText.readOnly = true;

    fontFamily.disabled = true;
    fontSize.disabled = true;
    textColor.disabled = true;
    backgroundColor.disabled = true;
    textAlignment.disabled = true;

    $("originalRecognisedText").value =
      object.data.recognisedText || "";

    $("correctionInput").value = "";

    correctionPanel.style.display = "block";

    showToast(
      "Text selected. Enter your replacement in the correction panel."
    );

  } else {

    correctionPanel.style.display = "none";

    elementText.readOnly = false;

    fontFamily.disabled = false;
    fontSize.disabled = false;
    textColor.disabled = false;
    backgroundColor.disabled = false;
    textAlignment.disabled = false;

    loadObjectProperties(object);
  }
}

function clearSelection() {

  selectedObject = null;

  propertyEmpty.hidden = false;
  propertyControls.hidden = true;

  if (correctionPanel) {
    correctionPanel.style.display = "none";
  }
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
    normalizeColor(object.fill) || "#222222";

  backgroundColor.value =
    normalizeColor(object.backgroundColor) || "#ffffff";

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
    (
      selectedObject.data?.type === "annotation" ||
      selectedObject.data?.type === "correction"
    )
  );
}

function normalizeColor(color) {

  if (typeof color !== "string") return "#222222";

  if (/^#[0-9a-f]{6}$/i.test(color)) {
    return color;
  }

  return "#222222";
}

/* =========================================================
   SAME-POSITION TEXT REPLACEMENT
   ========================================================= */

function addCorrection() {

  if (
    !selectedObject ||
    selectedObject.data?.type !== "ocr-region"
  ) {
    showToast("Please select recognised text first.");
    return;
  }

  const region = selectedObject;

  const originalText =
    region.data.recognisedText || "";

  const correctedText =
    $("correctionInput").value.trim();

  if (!correctedText) {
    showToast("Please enter your replacement text.");
    return;
  }

  const left = Math.max(0, region.left - 2);
  const top = Math.max(0, region.top - 2);

  const regionWidth = Math.max(
    25,
    region.getScaledWidth()
  );

  const regionHeight = Math.max(
    12,
    region.getScaledHeight()
  );

  /*
     Sample the background colour behind the recognised text.
     This creates a simple opaque patch for the replacement.
     It does not reconstruct textured backgrounds.
  */

  const backgroundSample =
    sampleOriginalColour(
      region.left + regionWidth / 2,
      region.top + regionHeight / 2
    );

  const estimatedFontSize = Math.max(
    9,
    Math.min(80, regionHeight * 0.82)
  );

  /*
     Allow the replacement to grow wider than the original
     word when necessary, while keeping it inside the page.
  */

  const estimatedWidth = Math.max(
    regionWidth + 8,
    correctedText.length * estimatedFontSize * 0.62 + 12
  );

  const availableWidth =
    originalDocument.width - left - 4;

  const replacementWidth = Math.max(
    regionWidth + 8,
    Math.min(estimatedWidth, availableWidth)
  );

  const correction = new Textbox(
    correctedText,
    {
      left,
      top,

      width: replacementWidth,

      fontFamily: "Arial",
      fontSize: estimatedFontSize,

      fill: "#222222",

      backgroundColor: backgroundSample,

      textAlign: "left",

      padding: 2,

      editable: true,
      selectable: true,
      evented: true,

      lockRotation: true,

      stroke: "#b58b35",
      strokeWidth: 0.8,

      objectCaching: false,

      data: {
        type: "correction",
        originalText,
        correctedText,
        clearlyLabelled: true
      }
    }
  );

  /*
     Remove the OCR selection outline and put the replacement
     at the same location. The underlying original image is
     preserved and is not modified.
  */

  editor.remove(region);

  editor.add(correction);

  editor.setActiveObject(correction);

  editor.renderAll();

  selectedObject = correction;

  correctionPanel.style.display = "none";

  elementText.readOnly = false;

  fontFamily.disabled = false;
  fontSize.disabled = false;
  textColor.disabled = false;
  backgroundColor.disabled = false;
  textAlignment.disabled = false;

  loadObjectProperties(correction);

  saveHistory();

  showToast(
    "Replacement placed in the selected position."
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

  const context = rotated.getContext("2d");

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
   COLOUR SAMPLING
   ========================================================= */

function sampleOriginalColour(x, y) {

  if (!originalDocument) return "#ffffff";

  const safeX = Math.max(
    0,
    Math.min(originalDocument.width - 1, Math.round(x))
  );

  const safeY = Math.max(
    0,
    Math.min(originalDocument.height - 1, Math.round(y))
  );

  const context = originalDocument.getContext("2d");

  const pixel = context.getImageData(
    safeX,
    safeY,
    1,
    1
  ).data;

  return (
    "#" +
    [...pixel.slice(0, 3)]
      .map(value => value.toString(16).padStart(2, "0"))
      .join("")
  );
}

/* =========================================================
   EXPORT COMPOSITION
   ========================================================= */

function createExportCanvas() {

  if (!editor || !originalDocument) {
    throw new Error("No document loaded.");
  }

  const padding = 65;

  const source = document.createElement("canvas");

  source.width = originalDocument.width;
  source.height = originalDocument.height;

  const rendered = editor.toCanvasElement({
    multiplier: 1
  });

  const context = source.getContext("2d");

  context.fillStyle = "#ffffff";

  context.fillRect(
    0,
    0,
    source.width,
    source.height
  );

  context.drawImage(
    rendered,
    0,
    0,
    source.width,
    source.height
  );

  const finalCanvas = document.createElement("canvas");

  finalCanvas.width = source.width;
  finalCanvas.height = source.height + padding + 35;

  const finalContext = finalCanvas.getContext("2d");

  finalContext.fillStyle = "#ffffff";

  finalContext.fillRect(
    0,
    0,
    finalCanvas.width,
    finalCanvas.height
  );

  finalContext.drawImage(source, 0, 0);

  finalContext.fillStyle = "#dedbe4";

  finalContext.fillRect(
    finalCanvas.width * 0.25,
    source.height + 32,
    finalCanvas.width * 0.5,
    1
  );

  finalContext.fillStyle = "#777184";

  finalContext.font = "bold 12px Arial";
  finalContext.textAlign = "center";

  finalContext.fillText(
    "EDITED COPY",
    finalCanvas.width / 2,
    source.height + 70
  );

  return finalCanvas;
}

/* =========================================================
   PNG EXPORT
   ========================================================= */

$("downloadButton").addEventListener("click", async () => {

  if (!documentLoaded) return;

  try {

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
   PDF EXPORT
   ========================================================= */

const pdfExportButton = document.createElement("button");

pdfExportButton.className = "secondary-button";

pdfExportButton.innerHTML =
  '<i data-lucide="file-pdf"></i> Export as PDF';

pdfExportButton.addEventListener("click", exportPDF);

$("downloadButton").insertAdjacentElement(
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
   DOCUMENT STATUS
   ========================================================= */

function updateStatus(message) {

  canvasStatus.textContent = message;
}

/* =========================================================
   NOTIFICATIONS
   ========================================================= */

let toastTimer;

function showToast(message) {

  let toast = document.querySelector(".toast");

  if (!toast) {

    toast = document.createElement("div");

    toast.className = "toast";

    document.body.appendChild(toast);
  }

  toast.textContent = message;

  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => {
    toast.remove();
  }, 3500);
}

/* =========================================================
   MOBILE MENU
   ========================================================= */

$("menuToggle").addEventListener("click", () => {

  $("sidebar").classList.toggle("open");
});

document.addEventListener("click", event => {

  const sidebar = $("sidebar");

  if (
    window.innerWidth <= 760 &&
    sidebar.classList.contains("open") &&
    !sidebar.contains(event.target) &&
    !$("menuToggle").contains(event.target)
  ) {

    sidebar.classList.remove("open");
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
   INITIAL APPLICATION STARTUP
   ========================================================= */

initializeEditor();

createCorrectionPanel();

if (window.lucide) {
  window.lucide.createIcons();
}

updateStatus("Ready to upload a document.");

console.log(
  "Smart Receipt Editor Version 1.2 initialized successfully."
);
