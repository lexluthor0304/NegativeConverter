import { VERTEX_SHADER_100, STEP3_FRAGMENT_SHADER_100 } from '../render/previewShader.js';
import { createGpuPreviewRenderer } from '../render/gpuPreviewRenderer.js';

export function createDisplayContext({
  webglState, updateCanvasVisibility, glBorder, resetGpuPreview, resetDisplayModes, glCanvas,
  schedulePreviewUpdate, state, GPU_PREVIEW_MODE, renderEnvironment, noteWebglRenderer
}) {
  function disableWebGLByError(err) {
    const message = err && err.message ? err.message : String(err);
    if (!webglState.disabledByError) {
      console.error('WebGL render failed. Falling back to CPU preview:', message, err);
    }
    webglState.disabledByError = true;
    webglState.lastError = message;
    updateCanvasVisibility();
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
      gl.deleteShader(shader);
      throw new Error(info);
    }
    return shader;
  }

  function createProgram(gl, vsSource, fsSource) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program) || 'Unknown program link error';
      gl.deleteProgram(program);
      throw new Error(info);
    }
    return program;
  }

  // Everything a lost or restored context leaves behind: nothing. The next render
  // creates the renderer again; a GPU frame on screen settles into its exact frame.
  function resetWebGLState() {
    webglState.gl = null;
    webglState.webgl2 = false;
    webglState.renderer2 = null;
    webglState.modesReady = false;
    webglState.borderUnderlay = null;
    glBorder.photo = null;
    webglState.program = null;
    webglState.quadBuffer = null;
    webglState.sourceTex = null;
    webglState.curveTex = null;
    webglState.sourceSize = { w: 0, h: 0 };
    webglState.maxTextureSize = 0;
    webglState.curveDirty = true;
    webglState.sourceDirty = true;
    webglState.lastError = null;
    resetGpuPreview();
    resetDisplayModes();
  }

  function attachWebGLContextHandlers() {
    if (webglState.handlersAttached) return;
    glCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      // Mark renderer as unavailable; fall back to CPU.
      resetWebGLState();
      updateCanvasVisibility();
      schedulePreviewUpdate();
    }, false);

    glCanvas.addEventListener('webglcontextrestored', () => {
      // Resources are lost; re-init lazily on next render.
      resetWebGLState();
      schedulePreviewUpdate();
    }, false);

    webglState.handlersAttached = true;
  }

  function initWebGLRenderer() {
    // The "WebGL Acceleration" checkbox was plumbed all the way to the engine
    // and read by nothing. Honour it here and in isWebGLActive: unchecking it
    // now genuinely falls back to the CPU preview path.
    if (state.coreUseWebGL === false) return false;
    if (webglState.disabledByError) return false;
    if (webglState.gl) return true;

    const attributes = {
      alpha: false,
      depth: false,
      stencil: false,
      antialias: false,
      preserveDrawingBuffer: false,
      premultipliedAlpha: false
    };
    // A canvas keeps the first context type it was given, so WebGL2 is asked for
    // first; WebGL1 remains the fallback where it does not exist.
    let gl = null;
    if (GPU_PREVIEW_MODE !== 'webgl1') {
      try {
        gl = glCanvas.getContext('webgl2', attributes);
      } catch {
        gl = null;
      }
    }
    const webgl2 = Boolean(gl);
    if (!gl) {
      try {
        gl = glCanvas.getContext('webgl', attributes);
      } catch {
        gl = null;
      }
    }

    if (!gl) {
      if (!renderEnvironment.rendererKnown) noteWebglRenderer(null);
      return false;
    }
    attachWebGLContextHandlers();

    if (webgl2) {
      if (gl.isContextLost()) return false;
      try {
        webglState.renderer2 = createGpuPreviewRenderer(gl);
      } catch (err) {
        // The canvas is a WebGL2 canvas now: the CPU display is the fallback.
        disableWebGLByError(err);
        return false;
      }
      webglState.gl = gl;
      webglState.webgl2 = true;
      webglState.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;
      webglState.curveDirty = true;
      webglState.sourceDirty = true;
      webglState.sourceSize = { w: 0, h: 0 };
      webglState.lastError = null;
      noteWebglRenderer(gl);
      return true;
    }

    try {
      webglState.program = createProgram(gl, VERTEX_SHADER_100, STEP3_FRAGMENT_SHADER_100);
    } catch (err) {
      console.warn('WebGL shader init failed:', err);
      return false;
    }

    webglState.gl = gl;
    webglState.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 0;

    // Full-screen quad
    webglState.quadBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, webglState.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1,
       1, -1,
      -1,  1,
       1,  1
    ]), gl.STATIC_DRAW);

    gl.useProgram(webglState.program);

    webglState.locations.aPos = gl.getAttribLocation(webglState.program, 'a_pos');
    webglState.locations.uImage = gl.getUniformLocation(webglState.program, 'u_image');
    webglState.locations.uCurve = gl.getUniformLocation(webglState.program, 'u_curve');
    webglState.locations.uWb = gl.getUniformLocation(webglState.program, 'u_wb');
    webglState.locations.uVib = gl.getUniformLocation(webglState.program, 'u_vib');
    webglState.locations.uCmy = gl.getUniformLocation(webglState.program, 'u_cmy');

    // Textures
    webglState.sourceTex = gl.createTexture();
    // A new texture has no storage yet: the first upload must allocate it.
    webglState.sourceSize = { w: 0, h: 0 };
    gl.bindTexture(gl.TEXTURE_2D, webglState.sourceTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    webglState.curveTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, webglState.curveTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    // Bind samplers
    gl.uniform1i(webglState.locations.uImage, 0);
    gl.uniform1i(webglState.locations.uCurve, 1);

    // Unpack state is per context and never changes after this.
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    webglState.curveDirty = true;
    webglState.sourceDirty = true;
    webglState.lastError = null;
    noteWebglRenderer(gl);

    return true;
  }

  return {
    disableWebGLByError, initWebGLRenderer
  };
}
