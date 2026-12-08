
/* =========================================================
   SMART DOCUMENT EDITOR
   Application Engine — Version 1.8
   Manual Formatting + Text Eraser + PNG/PDF Export
   Original Upload Preserved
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
   DOM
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
   STATE
   ========================================================= */

let editor = null;

/* The original uploaded image is never edited. */
let originalDocument = null;

/* This is the current working background, including rotation. */
let workingDocument = null;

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
let boldControl = null;
let pdfExportButton = null;

/* =========================================================
   HELPERS
   ========================================================= */

function updateStatus(message) {
  canvasStatus.textContent = message;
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

  toast._timer = setTimeout(() => toast.remove(), 3500);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function rgbToHex(r, g, b) {
  const h = value =>
    Math.round(clamp(value, 0, 255))
      .toString(16)
      .padStart(2, "0");

  return `#${h(r)}${h(g)}${h(b)}`;
}

function normalizeColor(value, fallback = "#222222") {
  return typeof value === "string" &&
    /^#[0-9a-f]{6}$/i.test(value)
    ? value
    : fallback;
}

function getSafeFileName(extension) {
  const name = originalFileName
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9_-]/gi, "_");

  return `${name || "document"}_edited_copy.${extension}`;
}

function refreshIcons() {
  if (window.lucide) {
    window.lucide.createIcons();
  }
}

/* =========================================================
   INITIALISE FABRIC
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
  const file = event.target.files?.[0];

  if (!file) return;

  if (!validateFile(file)) {
    fileInput.value = "";
    return;
  }

  try {
    showToast("Opening your document...");

    initializeEditor();

    let source;

    if (
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf")
    ) {
      source = await renderPDF(file);
    } else {
      source = await renderImage(file);
    }

    /*
      Keep a separate original copy.
      Editing happens on the Fabric working canvas.
    */

    originalDocument = await copyCanvas(source);
    workingDocument = await copyCanvas(source);

    originalFileName = file.name;

    await displayDocument(workingDocument);

    documentLoaded = true;

    documentName.textContent = file.name;

    documentInfo.textContent =
      `${source.width} × ${source.height} pixels`;

    emptyState.hidden = true;
    documentStage.hidden = false;
    editedCopyArea.hidden = false;

    scanButton.disabled = false;
    downloadButton.disabled = false;
    pdfExportButton.disabled = false;

    resetHistory();
    saveHistory();

    updateStatus("Document loaded successfully");

    showToast("Document uploaded successfully.");

  } catch (error) {
    console.error("Upload error:", error);
    showToast("Could not open this document. Please try another file.");
  }

  fileInput.value = "";
});

function validateFile(file) {
  const allowed = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "application/pdf"
  ];

  const isPDF =
    file.type === "application/pdf" ||
    file.name.toLowerCase().endsWith(".pdf");

  if (!allowed.includes(file.type) && !isPDF) {
    showToast("Please upload a JPG, PNG, WebP or PDF.");
    return false;
  }

  if (file.size > MAX_FILE_SIZE) {
    showToast("Maximum file size is 20MB.");
    return false;
  }

  return true;
}

function copyCanvas(source) {
  const output = document.createElement("canvas");

  output.width = source.width;
  output.height = source.height;

  output.getContext("2d").drawImage(source, 0, 0);

  return Promise.resolve(output);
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
  context.fillRect(0, 0, output.width, output.height);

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
   PDF IMPORT
   ========================================================= */

async function renderPDF(file) {
  updateStatus("Reading PDF...");

  const bytes = await file.arrayBuffer();

  const pdf = await pdfjsLib.getDocument({
    data: new Uint8Array(bytes)
  }).promise;

  const page = await pdf.getPage(1);

  const initialViewport = page.getViewport({ scale: 2 });

  const scale = Math.min(
    1,
    MAX_CANVAS_WIDTH / initialViewport.width,
    MAX_CANVAS_HEIGHT / initialViewport.height
  );

  const viewport = page.getViewport({
    scale: 2 * scale
  });

  const output = document.createElement("canvas");

  output.width = Math.ceil(viewport.width);
  output.height = Math.ceil(viewport.height);

  const context = output.getContext("2d", {
    willReadFrequently: true
  });

  await page.render({
    canvas: output,
    canvasContext: context,
    viewport
  }).promise;

  if (pdf.numPages > 1) {
    showToast("The first PDF page was imported. Multi-page editing is not yet supported.");
  }

  return output;
}

/* =========================================================
   DISPLAY DOCUMENT
   ========================================================= */

async function displayDocument(source) {
  initializeEditor();

  editor.clear();

  editor.setDimensions({
    width: source.width,
    height: source.height
  });

  editor.backgroundColor = "#ffffff";

  const image = await FabricImage.fromURL(
    source.toDataURL("image/png")
  );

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
    650 / source.width,
    850 / source.height
  );

  editor.setZoom(currentZoom);

  editor.setDimensions({
    width: source.width * currentZoom,
    height: source.height * currentZoom
  });

  editor.calcOffset();
  editor.renderAll();

  updateZoomLabel();
}

/* =========================================================
   OCR
   ========================================================= */

scanButton.addEventListener("click", scanDocument);

async function scanDocument() {
  if (!workingDocument || scanInProgress) return;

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
      workingDocument.toDataURL("image/png")
    );

    const words = result.data.words || [];

    const recognised = words.filter(word =>
      word.text?.trim() && word.confidence >= 40
    );

    for (const word of recognised) {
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

    updateStatus(`${recognised.length} text regions recognised`);

    showToast(`Scan complete. ${recognised.length} text regions found.`);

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
   TEXT STYLE ESTIMATION
   ========================================================= */

function analyseTextStyle(region) {
  const fallback = {
    fontFamily: "Arial",
    fontSize: clamp(region.height * 0.92, 8, 90),
    fontWeight: "normal",
    textColor: "#222222",
    backgroundColor: "#ffffff",
    alignment: "left"
  };

  if (!workingDocument) return fallback;

  const context = workingDocument.getContext("2d", {
    willReadFrequently: true
  });

  const x = clamp(
    Math.floor(region.left),
    0,
    workingDocument.width - 1
  );

  const y = clamp(
    Math.floor(region.top),
    0,
    workingDocument.height - 1
  );

  const width = clamp(
    Math.ceil(region.width),
    1,
    workingDocument.width - x
  );

  const height = clamp(
    Math.ceil(region.height),
    1,
    workingDocument.height - y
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
  } catch {
    return fallback;
  }

  const border = [];

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      if (
        px >= 2 &&
        py >= 2 &&
        px < width - 2 &&
        py < height - 2
      ) continue;

      const i = (py * width + px) * 4;

      border.push([
        pixels[i],
        pixels[i + 1],
        pixels[i + 2]
      ]);
    }
  }

  const average = channel => {
    if (!border.length) return 255;

    return border.reduce(
      (sum, pixel) => sum + pixel[channel],
      0
    ) / border.length;
  };

  const bgR = average(0);
  const bgG = average(1);
  const bgB = average(2);

  const brightness = (bgR + bgG + bgB) / 3;

  let inkCount = 0;
  let red = 0;
  let green = 0;
  let blue = 0;

  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];

    if ((r + g + b) / 3 < brightness - 35) {
      inkCount++;
      red += r;
      green += g;
      blue += b;
    }
  }

  const textColour = inkCount
    ? rgbToHex(
        red / inkCount,
        green / inkCount,
        blue / inkCount
      )
    : "#222222";

  return {
    fontFamily: "Arial",
    fontSize: clamp(region.height * 0.92, 8, 90),
    fontWeight:
      inkCount / Math.max(1, width * height) >= 0.19
        ? "bold"
        : "normal",
    textColor: textColour,
    backgroundColor: rgbToHex(bgR, bgG, bgB),
    alignment: "left"
  };
}

/* =========================================================
   BOLD CONTROL
   ========================================================= */

function createBoldControl() {
  if (boldControl) return;

  const section = document.createElement("div");

  section.className = "property-section";
  section.id = "boldControlSection";

  section.innerHTML = `
    <label style="display:block;margin-bottom:9px;">
      Text weight
    </label>

    <label style="
      display:flex;
      align-items:center;
      gap:9px;
      font-size:12px;
      cursor:pointer;
    ">
      <input
        type="checkbox"
        id="boldText"
        style="width:17px;height:17px;accent-color:#7046c5;"
      >
      Bold text
    </label>
  `;

  const alignmentSection = textAlignment.closest(".property-section");

  if (alignmentSection) {
    alignmentSection.insertAdjacentElement("afterend", section);
  } else {
    propertyControls.appendChild(section);
  }

  boldControl = $("boldText");

  boldControl.addEventListener("change", () => {
    if (!selectedObject) return;

    if (selectedObject.data?.type === "ocr-region") {
      return;
    }

    if (!isEditableText(selectedObject)) return;

    selectedObject.set({
      fontWeight: boldControl.checked ? "bold" : "normal"
    });

    editor.renderAll();
    saveHistory();
  });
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
      font-size:15px;
    ">
      Selected Text
    </h3>

    <p style="
      font-size:11px;
      color:#666;
      line-height:1.6;
    ">
      Adjust the formatting controls above, then erase the selected
      OCR region or enter replacement text. The original upload
      remains unchanged.
    </p>

    <label style="
      display:block;
      margin:13px 0 6px;
      font-size:11px;
      font-weight:600;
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
        font-size:12px;
      "
    >

    <label style="
      display:block;
      margin:13px 0 6px;
      font-size:11px;
      font-weight:600;
    ">
      Replacement text
    </label>

    <textarea
      id="correctionInput"
      rows="3"
      placeholder="Type your replacement text..."
      style="
        width:100%;
        padding:10px;
        border:1px solid #ccc;
        border-radius:7px;
        resize:vertical;
        box-sizing:border-box;
        font-size:12px;
      "
    ></textarea>

    <div id="styleEstimate" style="
      margin-top:10px;
      padding:10px;
      background:#f0eafa;
      border-radius:8px;
      font-size:11px;
      color:#542078;
      line-height:1.6;
    "></div>

    <button
      id="eraseSelectedButton"
      type="button"
      style="
        width:100%;
        padding:12px;
        margin-top:12px;
        background:#ffffff;
        color:#b33c3c;
        border:1px solid #e3bcbc;
        border-radius:8px;
        font-weight:700;
        cursor:pointer;
      "
    >
      Erase Selected Text
    </button>

    <button
      id="addCorrectionButton"
      type="button"
      style="
        width:100%;
        padding:12px;
        margin-top:9px;
        background:#542078;
        color:white;
        border:0;
        border-radius:8px;
        font-weight:700;
        cursor:pointer;
      "
    >
      Apply Replacement
    </button>
  `;

  propertyControls.appendChild(correctionPanel);

  $("eraseSelectedButton").addEventListener(
    "click",
    eraseSelectedText
  );

  $("addCorrectionButton").addEventListener(
    "click",
    addCorrection
  );
}

/* =========================================================
   SELECTION
   ========================================================= */

function handleSelection(event) {
  const object = event.selected?.[0];

  if (!object) return;

  selectedObject = object;

  propertyEmpty.hidden = true;
  propertyControls.hidden = false;

  createCorrectionPanel();
  createBoldControl();

  if (object.data?.type === "ocr-region") {
    showOCRProperties(object);
    return;
  }

  correctionPanel.style.display = "none";

  enableFormattingControls();

  loadObjectProperties(object);
}

function clearSelection() {
  selectedObject = null;

  propertyEmpty.hidden = false;
  propertyControls.hidden = true;

  if (correctionPanel) {
    correctionPanel.style.display = "none";
  }
}

function enableFormattingControls() {
  elementText.readOnly = false;

  fontFamily.disabled = false;
  fontSize.disabled = false;
  textColor.disabled = false;
  backgroundColor.disabled = false;
  textAlignment.disabled = false;

  if (boldControl) boldControl.disabled = false;
}

function showOCRProperties(region) {
  const style = analyseTextStyle(region);

  elementText.value = region.data.recognisedText || "";
  elementText.readOnly = true;

  /*
    Important: formatting controls remain enabled.
    Detected values are starting suggestions, not locked settings.
  */

  fontFamily.disabled = false;
  fontSize.disabled = false;
  textColor.disabled = false;
  backgroundColor.disabled = false;
  textAlignment.disabled = false;

  fontFamily.value = style.fontFamily;
  fontSize.value = Math.round(style.fontSize);
  textColor.value = style.textColor;
  backgroundColor.value = style.backgroundColor;
  textAlignment.value = style.alignment;

  $("textColorValue").textContent =
    style.textColor.toUpperCase();

  $("backgroundColorValue").textContent =
    style.backgroundColor.toUpperCase();

  if (boldControl) {
    boldControl.disabled = false;
    boldControl.checked = style.fontWeight === "bold";
  }

  $("originalRecognisedText").value =
    region.data.recognisedText || "";

  $("correctionInput").value = "";

  $("styleEstimate").textContent =
    "Appearance detection provides an estimate. You can manually " +
    "change the font, size, colour, background, alignment and boldness " +
    "using the controls above.";

  correctionPanel.style.display = "block";
}

/* =========================================================
   OBJECT PROPERTIES
   ========================================================= */

function isEditableText(object) {
  return (
    object &&
    (
      object.data?.type === "annotation" ||
      object.data?.type === "replacement"
    ) &&
    typeof object.text === "string"
  );
}

function loadObjectProperties(object) {
  if (!object) return;

  const editable = isEditableText(object);

  elementText.value = object.text || "";
  elementText.readOnly = !editable;

  fontFamily.value = object.fontFamily || "Arial";
  fontSize.value = object.fontSize || 16;

  textColor.value = normalizeColor(object.fill);
  backgroundColor.value = normalizeColor(
    object.backgroundColor,
    "#ffffff"
  );

  textAlignment.value = object.textAlign || "left";

  $("textColorValue").textContent =
    textColor.value.toUpperCase();

  $("backgroundColorValue").textContent =
    backgroundColor.value.toUpperCase();

  if (boldControl) {
    boldControl.checked = object.fontWeight === "bold";
  }

  fontFamily.disabled = !editable;
  fontSize.disabled = !editable;
  textColor.disabled = !editable;
  backgroundColor.disabled = !editable;
  textAlignment.disabled = !editable;

  if (boldControl) boldControl.disabled = !editable;
}

/* =========================================================
   MANUAL FORMATTING
   ========================================================= */

elementText.addEventListener("input", () => {
  if (!isEditableText(selectedObject)) return;

  selectedObject.set("text", elementText.value);

  editor.renderAll();
  scheduleHistory();
});

fontFamily.addEventListener("change", () => {
  if (!selectedObject) return;

  if (selectedObject.data?.type === "ocr-region") return;
  if (!isEditableText(selectedObject)) return;

  selectedObject.set("fontFamily", fontFamily.value);

  editor.renderAll();
  saveHistory();
});

fontSize.addEventListener("change", () => {
  if (!selectedObject) return;
  if (selectedObject.data?.type === "ocr-region") return;
  if (!isEditableText(selectedObject)) return;

  const value = clamp(Number(fontSize.value) || 16, 1, 200);

  fontSize.value = value;

  selectedObject.set("fontSize", value);

  editor.renderAll();
  saveHistory();
});

textColor.addEventListener("input", () => {
  if (!selectedObject) return;

  if (selectedObject.data?.type === "ocr-region") return;
  if (!isEditableText(selectedObject)) return;

  selectedObject.set("fill", textColor.value);

  $("textColorValue").textContent =
    textColor.value.toUpperCase();

  editor.renderAll();
  scheduleHistory();
});

backgroundColor.addEventListener("input", () => {
  if (!selectedObject) return;

  if (selectedObject.data?.type === "ocr-region") return;
  if (!isEditableText(selectedObject)) return;

  selectedObject.set("backgroundColor", backgroundColor.value);

  $("backgroundColorValue").textContent =
    backgroundColor.value.toUpperCase();

  editor.renderAll();
  scheduleHistory();
});

textAlignment.addEventListener("change", () => {
  if (!selectedObject) return;

  if (selectedObject.data?.type === "ocr-region") return;
  if (!isEditableText(selectedObject)) return;

  selectedObject.set("textAlign", textAlignment.value);

  editor.renderAll();
  saveHistory();
});

/* =========================================================
   BACKGROUND PATCH
   ========================================================= */

function createBackgroundPatch(region, style) {
  /*
    The selected OCR region is covered on the working copy.
    A flat sampled background works best on plain backgrounds.
    Complex textures and patterns may need manual touch-up.
  */

  const left = Math.max(0, region.left);
  const top = Math.max(0, region.top);

  const width = Math.min(
    region.getScaledWidth(),
    workingDocument.width - left
  );

  const height = Math.min(
    region.getScaledHeight(),
    workingDocument.height - top
  );

  return new Rect({
    left,
    top,
    width,
    height,

    fill: style.backgroundColor,
    stroke: style.backgroundColor,
    strokeWidth: 0,

    selectable: false,
    evented: false,

    objectCaching: false,

    data: {
      type: "correction-background"
    }
  });
}

/* =========================================================
   ERASE SELECTED TEXT
   ========================================================= */

function eraseSelectedText() {
  if (
    !selectedObject ||
    selectedObject.data?.type !== "ocr-region"
  ) {
    showToast("Select a recognised text region first.");
    return;
  }

  const region = selectedObject;
  const style = analyseTextStyle(region);

  const patch = createBackgroundPatch(region, style);

  editor.remove(region);
  editor.add(patch);

  editor.discardActiveObject();
  editor.renderAll();

  selectedObject = null;

  propertyEmpty.hidden = false;
  propertyControls.hidden = true;

  correctionPanel.style.display = "none";

  saveHistory();

  updateStatus("Selected OCR region erased on the working copy.");

  showToast(
    "Selected region erased. Check the background and undo if necessary."
  );
}

/* =========================================================
   APPLY REPLACEMENT
   ========================================================= */

function addCorrection() {
  if (
    !selectedObject ||
    selectedObject.data?.type !== "ocr-region"
  ) {
    showToast("Select recognised text first.");
    return;
  }

  const region = selectedObject;

  const replacementText =
    $("correctionInput").value.trim();

  if (!replacementText) {
    showToast("Enter replacement text first.");
    return;
  }

  const style = analyseTextStyle(region);

  /*
    Use the manual controls, not just automatic detection.
  */

  const chosenStyle = {
    fontFamily: fontFamily.value || style.fontFamily,
    fontSize: clamp(Number(fontSize.value) || style.fontSize, 1, 200),
    fontWeight: boldControl?.checked ? "bold" : "normal",
    textColor: normalizeColor(textColor.value, style.textColor),
    backgroundColor: normalizeColor(
      backgroundColor.value,
      style.backgroundColor
    ),
    alignment: textAlignment.value || "left"
  };

  const left = region.left;
  const top = region.top;

  const originalWidth = region.getScaledWidth();
  const originalHeight = region.getScaledHeight();

  const measureCanvas = document.createElement("canvas");
  const measureContext = measureCanvas.getContext("2d");

  measureContext.font =
    `${chosenStyle.fontWeight} ${chosenStyle.fontSize}px "${chosenStyle.fontFamily}"`;

  const measuredWidth =
    measureContext.measureText(replacementText).width;

  const availableWidth = Math.max(
    1,
    workingDocument.width - left
  );

  const replacementWidth = Math.min(
    availableWidth,
    Math.max(originalWidth, measuredWidth + 8)
  );

  const replacementHeight = Math.max(
    originalHeight,
    chosenStyle.fontSize * 1.4
  );

  const patch = new Rect({
    left,
    top,
    width: replacementWidth,
    height: replacementHeight,

    fill: chosenStyle.backgroundColor,
    stroke: chosenStyle.backgroundColor,
    strokeWidth: 0,

    selectable: false,
    evented: false,

    data: {
      type: "correction-background"
    }
  });

  const replacement = new Textbox(replacementText, {
    left,
    top: top - Math.max(
      0,
      (replacementHeight - originalHeight) / 2
    ),

    width: replacementWidth,
    height: replacementHeight,

    fontFamily: chosenStyle.fontFamily,
    fontSize: chosenStyle.fontSize,
    fontWeight: chosenStyle.fontWeight,

    fill: chosenStyle.textColor,
    textAlign: chosenStyle.alignment,

    lineHeight: 1.1,
    padding: 0,

    backgroundColor: "rgba(0,0,0,0)",

    editable: true,
    selectable: true,
    evented: true,

    splitByGrapheme: true,

    data: {
      type: "replacement",
      originalText: region.data.recognisedText || ""
    }
  });

  editor.remove(region);

  editor.add(patch);
  editor.add(replacement);

  editor.setActiveObject(replacement);
  editor.renderAll();

  correctionPanel.style.display = "none";

  selectedObject = replacement;

  loadObjectProperties(replacement);

  saveHistory();

  updateStatus("Replacement applied to working copy.");

  showToast("Replacement applied successfully.");
}

/* =========================================================
   TOOL MODES
   ========================================================= */

function setMode(mode) {
  currentMode = mode;

  editor.discardActiveObject();

  editor.selection = mode === "select";

  editor.forEachObject(object => {
    object.evented =
      object.data?.type !== "correction-background";
  });

  editor.renderAll();

  document.querySelectorAll(".tool-button").forEach(button => {
    button.classList.remove("active");
  });

  const ids = {
    select: "selectTool",
    text: "textTool",
    redact: "redactTool"
  };

  $(ids[mode])?.classList.add("active");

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
  showToast("Tap the document to add text.");
});

$("redactTool").addEventListener("click", () => {
  setMode("redact");
  showToast("Select a recognised region to redact it.");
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
   ADD TEXT ANNOTATION
   ========================================================= */

function addAnnotation(x, y) {
  const annotation = new IText("New text", {
    left: x,
    top: y,

    fontFamily: "Arial",
    fontSize: 20,
    fontWeight: "normal",

    fill: "#333333",
    backgroundColor: "rgba(255,255,255,0.92)",

    editable: true,
    selectable: true,
    evented: true,

    padding: 4,

    data: {
      type: "annotation"
    }
  });

  editor.add(annotation);
  editor.setActiveObject(annotation);

  annotation.enterEditing();

  editor.renderAll();

  setMode("select");

  editor.setActiveObject(annotation);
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

  editor.remove(region);
  editor.add(rectangle);

  editor.setActiveObject(rectangle);
  editor.renderAll();

  saveHistory();

  setMode("select");

  showToast("Selected region redacted on the working copy.");
}

/* =========================================================
   ZOOM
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
  if (!editor || !workingDocument) return;

  editor.setZoom(currentZoom);

  editor.setDimensions({
    width: workingDocument.width * currentZoom,
    height: workingDocument.height * currentZoom
  });

  editor.calcOffset();
  editor.renderAll();

  updateZoomLabel();
}

function updateZoomLabel() {
  zoomLevel.textContent = `${Math.round(currentZoom * 100)}%`;
}

/* =========================================================
   ROTATION
   ========================================================= */

$("rotateButton").addEventListener("click", async () => {
  if (!workingDocument) return;

  const rotated = document.createElement("canvas");

  rotated.width = workingDocument.height;
  rotated.height = workingDocument.width;

  const context = rotated.getContext("2d", {
    willReadFrequently: true
  });

  context.translate(
    rotated.width / 2,
    rotated.height / 2
  );

  context.rotate(Math.PI / 2);

  context.drawImage(
    workingDocument,
    -workingDocument.width / 2,
    -workingDocument.height / 2
  );

  workingDocument = rotated;

  await displayDocument(rotated);

  resetHistory();
  saveHistory();

  documentInfo.textContent =
    `${rotated.width} × ${rotated.height} pixels`;

  updateStatus("Working copy rotated. Original upload preserved.");

  showToast("Document rotated.");
});

/* =========================================================
   UNDO / REDO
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
    await editor.loadFromJSON(JSON.parse(history[index]));

    historyIndex = index;

    editor.renderAll();
    clearSelection();

  } catch (error) {
    console.error("Undo/redo error:", error);
    showToast("Could not restore this editing step.");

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
   EXPORT WORKING DOCUMENT
   ========================================================= */

function createDocumentExportCanvas() {
  if (!editor || !workingDocument) {
    throw new Error("No document loaded.");
  }

  const previousZoom = currentZoom;

  const ocrRegions = editor.getObjects().filter(
    object => object.data?.type === "ocr-region"
  );

  let output;

  try {
    /*
      OCR selection outlines are temporary and are not exported.
    */

    ocrRegions.forEach(region => editor.remove(region));

    editor.discardActiveObject();

    editor.setZoom(1);

    editor.setDimensions({
      width: workingDocument.width,
      height: workingDocument.height
    });

    editor.calcOffset();
    editor.renderAll();

    /*
      Fabric 6 expects the multiplier as a number.
      The previous version passed an object here.
    */

    const rendered = editor.toCanvasElement(1);

    output = document.createElement("canvas");

    output.width = workingDocument.width;
    output.height = workingDocument.height;

    const context = output.getContext("2d");

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, output.width, output.height);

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

    currentZoom = previousZoom;

    editor.setZoom(currentZoom);

    editor.setDimensions({
      width: workingDocument.width * currentZoom,
      height: workingDocument.height * currentZoom
    });

    editor.calcOffset();
    editor.renderAll();
  }

  return output;
}

/* =========================================================
   EDITED COPY LABEL
   ========================================================= */

function createExportCanvas() {
  const source = createDocumentExportCanvas();

  const gap = 65;
  const labelHeight = 70;
  const bottomPadding = 30;

  const finalCanvas = document.createElement("canvas");

  finalCanvas.width = source.width;

  finalCanvas.height =
    source.height + gap + labelHeight + bottomPadding;

  const context = finalCanvas.getContext("2d");

  context.fillStyle = "#ffffff";

  context.fillRect(
    0,
    0,
    finalCanvas.width,
    finalCanvas.height
  );

  context.drawImage(source, 0, 0);

  const labelY = source.height + gap;

  context.fillStyle = "#e4e1e9";

  context.fillRect(
    source.width * 0.25,
    labelY,
    source.width * 0.5,
    1
  );

  context.fillStyle = "#542078";
  context.font = "bold 18px Arial";
  context.textAlign = "center";

  context.fillText(
    "EDITED COPY",
    source.width / 2,
    labelY + 35
  );

  return finalCanvas;
}

/* =========================================================
   DOWNLOAD HELPERS
   ========================================================= */

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");

  link.href = url;
  link.download = filename;

  document.body.appendChild(link);

  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function canvasToBlob(canvas, type = "image/png") {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error("Could not create export file."));
    }, type);
  });
}

/* =========================================================
   PNG EXPORT
   ========================================================= */

downloadButton.addEventListener("click", async () => {
  if (!documentLoaded) return;

  try {
    updateStatus("Preparing PNG...");

    const output = createExportCanvas();
    const blob = await canvasToBlob(output, "image/png");

    downloadBlob(blob, getSafeFileName("png"));

    updateStatus("PNG exported successfully.");

    showToast("Edited copy downloaded as PNG.");

  } catch (error) {
    console.error("PNG export error:", error);

    updateStatus("PNG export failed.");

    showToast("Could not export PNG. Please try again.");
  }
});

/* =========================================================
   PDF EXPORT BUTTON
   ========================================================= */

pdfExportButton = document.createElement("button");

pdfExportButton.type = "button";
pdfExportButton.className = "secondary-button";
pdfExportButton.disabled = true;

pdfExportButton.innerHTML =
  '<i data-lucide="file-text"></i> Export as PDF';

downloadButton.insertAdjacentElement(
  "afterend",
  pdfExportButton
);

pdfExportButton.addEventListener("click", exportPDF);

refreshIcons();

/* =========================================================
   PDF EXPORT
   ========================================================= */

async function exportPDF() {
  if (!documentLoaded) return;

  const pdfLibrary = window.PDFLib;

  if (!pdfLibrary?.PDFDocument) {
    showToast(
      "PDF library did not load. Refresh the page and try again."
    );
    return;
  }

  try {
    updateStatus("Preparing PDF...");
    showToast("Creating your PDF...");

    const outputCanvas = createExportCanvas();

    const pngBlob = await canvasToBlob(
      outputCanvas,
      "image/png"
    );

    const pngBytes = new Uint8Array(
      await pngBlob.arrayBuffer()
    );

    const pdf = await pdfLibrary.PDFDocument.create();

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
      getSafeFileName("pdf")
    );

    updateStatus("PDF exported successfully.");

    showToast("Edited copy downloaded as PDF.");

  } catch (error) {
    console.error("PDF export error:", error);

    updateStatus("PDF export failed.");

    showToast("PDF export failed. Please try again.");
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
      showToast("Document library will be added in a future release.");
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
createBoldControl();

if (window.lucide) {
  window.lucide.createIcons();
}

updateStatus("Ready to upload a document.");

console.log(
  "Smart Document Editor Version 1.8 initialized."
);
