export function createSamplingLoupe({
  canvasContainer, clampBetween, state, applyAdjustmentsToBuffer
}) {
  const loupe = document.getElementById('loupe');
  const loupeCanvas = document.getElementById('loupeCanvas');
  const loupeCtx = loupeCanvas.getContext('2d');
  const loupeInfo = document.getElementById('loupeInfo');

  const loupeSrcCanvas = document.createElement('canvas');
  const loupeSrcCtx = loupeSrcCanvas.getContext('2d', { willReadFrequently: true });

  // ===========================================
  // Sampling Loupe (Magnifier)
  // ===========================================
  const LOUPE_PATCH_SIZE = 31;
  const LOUPE_HALF = (LOUPE_PATCH_SIZE - 1) / 2;
  const loupePatchData = new Uint8ClampedArray(LOUPE_PATCH_SIZE * LOUPE_PATCH_SIZE * 4);
  const loupePatch = new ImageData(loupePatchData, LOUPE_PATCH_SIZE, LOUPE_PATCH_SIZE);
  const loupePatchAdjustedData = new Uint8ClampedArray(LOUPE_PATCH_SIZE * LOUPE_PATCH_SIZE * 4);
  const loupePatchAdjusted = new ImageData(loupePatchAdjustedData, LOUPE_PATCH_SIZE, LOUPE_PATCH_SIZE);

  loupeSrcCanvas.width = LOUPE_PATCH_SIZE;
  loupeSrcCanvas.height = LOUPE_PATCH_SIZE;

  let loupeRaf = 0;
  let loupePending = null;

  function showLoupe() {
    loupe.style.display = 'block';
  }

  function hideLoupe() {
    if (loupeRaf) cancelAnimationFrame(loupeRaf);
    loupeRaf = 0;
    loupePending = null;
    loupe.style.display = 'none';
    loupeInfo.textContent = '';
  }

  function positionLoupe(clientX, clientY, touch) {
    const containerRect = canvasContainer.getBoundingClientRect();
    const loupeRect = loupe.getBoundingClientRect();

    const offset = 18;
    const margin = 6;
    let left = clientX - containerRect.left + offset;
    let top = clientY - containerRect.top + offset;

    // A finger hides what is under and below it: the loupe stands above, or beside it at the top.
    if (touch) {
      top = clientY - containerRect.top - loupeRect.height - 3 * offset;
      if (top >= margin) left = clientX - containerRect.left - loupeRect.width / 2;
      else { top = margin; left += 2 * offset; }
    }

    if (left + loupeRect.width + margin > containerRect.width) {
      left = clientX - containerRect.left - loupeRect.width - offset;
    }
    if (top + loupeRect.height + margin > containerRect.height) {
      top = clientY - containerRect.top - loupeRect.height - offset;
    }

    const maxLeft = Math.max(margin, containerRect.width - loupeRect.width - margin);
    const maxTop = Math.max(margin, containerRect.height - loupeRect.height - margin);
    loupe.style.left = clampBetween(left, margin, maxLeft) + 'px';
    loupe.style.top = clampBetween(top, margin, maxTop) + 'px';
  }

  function fillLoupePatchFromSource(sourceData, cx, cy) {
    const { width, height, data } = sourceData;
    let dstIdx = 0;
    for (let py = 0; py < LOUPE_PATCH_SIZE; py++) {
      const sy = clampBetween(cy + py - LOUPE_HALF, 0, height - 1);
      const row = sy * width * 4;
      for (let px = 0; px < LOUPE_PATCH_SIZE; px++) {
        const sx = clampBetween(cx + px - LOUPE_HALF, 0, width - 1);
        const srcIdx = row + sx * 4;
        loupePatchData[dstIdx] = data[srcIdx];
        loupePatchData[dstIdx + 1] = data[srcIdx + 1];
        loupePatchData[dstIdx + 2] = data[srcIdx + 2];
        loupePatchData[dstIdx + 3] = 255;
        dstIdx += 4;
      }
    }
  }

  function drawLoupeOverlay() {
    const pixelSize = loupeCanvas.width / LOUPE_PATCH_SIZE;
    const center = LOUPE_HALF * pixelSize + pixelSize / 2;
    const centerPixel = LOUPE_HALF * pixelSize;

    // Center pixel outline
    loupeCtx.lineWidth = 2;
    loupeCtx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
    loupeCtx.strokeRect(centerPixel, centerPixel, pixelSize, pixelSize);
    loupeCtx.lineWidth = 1;
    loupeCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    loupeCtx.strokeRect(centerPixel + 0.5, centerPixel + 0.5, pixelSize - 1, pixelSize - 1);

    // Crosshair (with outline for contrast)
    loupeCtx.lineCap = 'butt';
    loupeCtx.beginPath();
    loupeCtx.lineWidth = 3;
    loupeCtx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    loupeCtx.moveTo(center, 0);
    loupeCtx.lineTo(center, loupeCanvas.height);
    loupeCtx.moveTo(0, center);
    loupeCtx.lineTo(loupeCanvas.width, center);
    loupeCtx.stroke();

    loupeCtx.beginPath();
    loupeCtx.lineWidth = 1;
    loupeCtx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
    loupeCtx.moveTo(center, 0);
    loupeCtx.lineTo(center, loupeCanvas.height);
    loupeCtx.moveTo(0, center);
    loupeCtx.lineTo(loupeCanvas.width, center);
    loupeCtx.stroke();
  }

  function updateLoupe() {
    loupeRaf = 0;
    const pending = loupePending;
    loupePending = null;

    if (!pending || !state.samplingMode || state.cropping) {
      hideLoupe();
      return;
    }

    const target = pending.target;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      hideLoupe();
      return;
    }

    const relX = (pending.clientX - rect.left) / rect.width;
    const relY = (pending.clientY - rect.top) / rect.height;
    if (relX < 0 || relX > 1 || relY < 0 || relY > 1) {
      hideLoupe();
      return;
    }

    let sourceData = null;
    const showAdjusted = state.samplingMode === 'whiteBalance';
    if (state.samplingMode === 'filmBase') {
      sourceData = state.geometryPending ? null : state.croppedImageData || state.originalImageData;
    } else if (state.samplingMode === 'whiteBalance') {
      sourceData = state.processedImageData;
    }
    if (!sourceData) {
      hideLoupe();
      return;
    }

    const cx = clampBetween(Math.floor(relX * sourceData.width), 0, sourceData.width - 1);
    const cy = clampBetween(Math.floor(relY * sourceData.height), 0, sourceData.height - 1);

    fillLoupePatchFromSource(sourceData, cx, cy);

    let centerR = 0, centerG = 0, centerB = 0;
    const centerIdx = (LOUPE_HALF * LOUPE_PATCH_SIZE + LOUPE_HALF) * 4;

    if (showAdjusted) {
      applyAdjustmentsToBuffer(loupePatch, state, loupePatchAdjusted, 'full');
      loupeSrcCtx.putImageData(loupePatchAdjusted, 0, 0);
      centerR = loupePatchAdjustedData[centerIdx];
      centerG = loupePatchAdjustedData[centerIdx + 1];
      centerB = loupePatchAdjustedData[centerIdx + 2];
    } else {
      loupeSrcCtx.putImageData(loupePatch, 0, 0);
      centerR = loupePatchData[centerIdx];
      centerG = loupePatchData[centerIdx + 1];
      centerB = loupePatchData[centerIdx + 2];
    }

    loupeCtx.imageSmoothingEnabled = false;
    loupeCtx.clearRect(0, 0, loupeCanvas.width, loupeCanvas.height);
    loupeCtx.drawImage(loupeSrcCanvas, 0, 0, loupeCanvas.width, loupeCanvas.height);
    drawLoupeOverlay();

    loupeInfo.textContent = `RGB ${centerR} ${centerG} ${centerB}`;

    showLoupe();
    positionLoupe(pending.clientX, pending.clientY, pending.touch);
  }

  function handleLoupePointer(e) {
    if (!state.samplingMode || state.cropping) {
      hideLoupe();
      return;
    }

    loupePending = {
      clientX: e.clientX,
      clientY: e.clientY,
      target: e.currentTarget,
      touch: e.pointerType === 'touch'
    };

    if (!loupeRaf) {
      loupeRaf = requestAnimationFrame(updateLoupe);
    }
  }

  return {
    hideLoupe, handleLoupePointer
  };
}
