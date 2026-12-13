/* 이미지 자르기 · 회전 · 반전 — 100% 브라우저 로컬 처리. 서버 전송·외부 라이브러리 없음. */
'use strict';

/* ============================================================
   1) 순수 계산 로직 (DOM 없이 단위 테스트 가능)
   ============================================================ */
var CropCore = (function () {
  var PRESET_RATIOS = {
    'free': null,
    '1:1': 1,
    '4:3': 4 / 3,
    '16:9': 16 / 9,
    '9:16': 9 / 16,
    '3:2': 3 / 2
  };

  var FORMATS = {
    'image/png': { ext: 'png', quality: false, label: 'PNG' },
    'image/jpeg': { ext: 'jpg', quality: true, label: 'JPG' },
    'image/webp': { ext: 'webp', quality: true, label: 'WebP' }
  };

  function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

  function toInt(v, fallback) {
    var n = Math.round(Number(v));
    return isFinite(n) ? n : (typeof fallback === 'number' ? fallback : 0);
  }

  function normRotation(r) {
    var n = Math.round((Number(r) || 0) / 90) * 90;
    return ((n % 360) + 360) % 360;
  }

  /* 회전 반영 후 캔버스 크기 */
  function orientedSize(w, h, rotation) {
    var n = normRotation(rotation);
    return (n === 90 || n === 270)
      ? { w: toInt(h), h: toInt(w) }
      : { w: toInt(w), h: toInt(h) };
  }

  /* 자르기 영역을 이미지 안으로 보정 (최소 1px, 정수) */
  function clampCrop(rect, ow, oh) {
    var W = Math.max(1, toInt(ow));
    var H = Math.max(1, toInt(oh));
    var w = clamp(toInt(rect && rect.w, W), 1, W);
    var h = clamp(toInt(rect && rect.h, H), 1, H);
    var x = clamp(toInt(rect && rect.x, 0), 0, W - w);
    var y = clamp(toInt(rect && rect.y, 0), 0, H - h);
    return { x: x, y: y, w: w, h: h };
  }

  function fullCrop(ow, oh) {
    return { x: 0, y: 0, w: Math.max(1, toInt(ow)), h: Math.max(1, toInt(oh)) };
  }

  function ratioOf(preset) {
    return Object.prototype.hasOwnProperty.call(PRESET_RATIOS, preset) ? PRESET_RATIOS[preset] : null;
  }

  /* 폭 w에 대해 비율에 가장 가까운 정수 (w, h) */
  function snapRatio(w, ratio) {
    var base = Math.max(1, Math.round(w));
    var best = { w: base, h: Math.max(1, Math.round(base / ratio)), err: Infinity };
    var order = [0, -1, 1, -2, 2];
    for (var i = 0; i < order.length; i++) {
      var ww = base + order[i];
      if (ww < 1) continue;
      var hh = Math.max(1, Math.round(ww / ratio));
      var err = Math.abs(ww / hh - ratio);
      if (err < best.err - 1e-12) best = { w: ww, h: hh, err: err };
    }
    return { w: best.w, h: best.h };
  }

  /* 비율을 지키면서 maxW × maxH 상자에 들어가는 가장 큰 정수 크기 */
  function fitRatioInBox(maxW, maxH, ratio) {
    var W = Math.max(1, Math.floor(maxW));
    var H = Math.max(1, Math.floor(maxH));
    var w = Math.min(W, Math.floor(H * ratio));
    if (w < 1) w = 1;
    var s = snapRatio(w, ratio);
    var ww = s.w, hh = s.h;
    if (ww > W) { ww = W; hh = Math.max(1, Math.round(ww / ratio)); }
    if (hh > H) { hh = H; ww = Math.max(1, Math.round(hh * ratio)); }
    ww = Math.max(1, Math.min(ww, W));
    hh = Math.max(1, Math.min(hh, H));
    return { w: ww, h: hh };
  }

  /* 현재 영역을 비율에 맞춰 (중심 유지, 영역 안에서 최대) 정리 */
  function fitRatio(rect, ratio, ow, oh) {
    var r = clampCrop(rect, ow, oh);
    if (!ratio) return r;
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    var size = fitRatioInBox(r.w, r.h, ratio);
    var x = Math.round(cx - size.w / 2);
    var y = Math.round(cy - size.h / 2);
    return clampCrop({ x: x, y: y, w: size.w, h: size.h }, ow, oh);
  }

  /* 주어진 비율로 이미지 안에서 가운데 최대 영역 */
  function maxRatioCrop(ratio, ow, oh) {
    if (!ratio) return fullCrop(ow, oh);
    var size = fitRatioInBox(ow, oh, ratio);
    return clampCrop({
      x: Math.round((ow - size.w) / 2),
      y: Math.round((oh - size.h) / 2),
      w: size.w,
      h: size.h
    }, ow, oh);
  }

  /* 드래그로 크기 조절. handle: n/s/e/w/ne/nw/se/sw, px·py는 이미지 좌표 */
  function resizeCrop(start, handle, px, py, ratio, ow, oh) {
    var W = Math.max(1, toInt(ow));
    var H = Math.max(1, toInt(oh));
    var s = clampCrop(start, W, H);
    var x = clamp(px === null || px === undefined ? 0 : px, 0, W);
    var y = clamp(py === null || py === undefined ? 0 : py, 0, H);

    var left = s.x, top = s.y, right = s.x + s.w, bottom = s.y + s.h;

    if (!ratio) {
      if (handle.indexOf('w') >= 0) left = clamp(x, 0, right - 1);
      if (handle.indexOf('e') >= 0) right = clamp(x, left + 1, W);
      if (handle.indexOf('n') >= 0) top = clamp(y, 0, bottom - 1);
      if (handle.indexOf('s') >= 0) bottom = clamp(y, top + 1, H);
      return clampCrop({ x: left, y: top, w: right - left, h: bottom - top }, W, H);
    }

    var horiz = handle.indexOf('e') >= 0 || handle.indexOf('w') >= 0;
    var vert = handle.indexOf('n') >= 0 || handle.indexOf('s') >= 0;

    if (horiz && vert) {
      var ax = handle.indexOf('e') >= 0 ? s.x : s.x + s.w;
      var ay = handle.indexOf('s') >= 0 ? s.y : s.y + s.h;
      var dw = Math.abs(x - ax), dh = Math.abs(y - ay);
      var maxW = handle.indexOf('e') >= 0 ? W - ax : ax;
      var maxH = handle.indexOf('s') >= 0 ? H - ay : ay;
      var wantW = Math.max(1, Math.round(Math.max(dw, dh * ratio)));
      var pair = fitRatioInBox(Math.min(wantW, maxW), maxH, ratio);
      var w = pair.w;
      var h = pair.h;
      return clampCrop({
        x: handle.indexOf('e') >= 0 ? ax : ax - w,
        y: handle.indexOf('s') >= 0 ? ay : ay - h,
        w: w, h: h
      }, W, H);
    }

    if (horiz) {
      var hx = handle.indexOf('e') >= 0 ? s.x : s.x + s.w;
      var maxW = handle.indexOf('e') >= 0 ? W - hx : hx;
      var pairH = fitRatioInBox(clamp(Math.abs(x - hx), 1, maxW), H, ratio);
      return clampCrop({
        x: handle.indexOf('e') >= 0 ? hx : hx - pairH.w,
        y: Math.round(s.y + s.h / 2 - pairH.h / 2),
        w: pairH.w, h: pairH.h
      }, W, H);
    }

    var vy = handle.indexOf('s') >= 0 ? s.y : s.y + s.h;
    var maxH = handle.indexOf('s') >= 0 ? H - vy : vy;
    var hh = clamp(Math.abs(y - vy), 1, maxH);
    var pairV = fitRatioInBox(W, hh, ratio);
    if (pairV.h > maxH) { pairV.h = Math.max(1, Math.floor(maxH)); pairV.w = Math.max(1, Math.round(pairV.h * ratio)); }
    return clampCrop({
      x: Math.round(s.x + s.w / 2 - pairV.w / 2),
      y: handle.indexOf('s') >= 0 ? vy : vy - pairV.h,
      w: pairV.w, h: pairV.h
    }, W, H);
  }

  /* 회전·반전 시 같은 사진 부분을 계속 가리키도록 좌표 이동 */
  function rotateCrop(rect, dir, ow, oh) {
    var c = clampCrop(rect, ow, oh);
    if (dir === 'cw') {
      return clampCrop({ x: oh - (c.y + c.h), y: c.x, w: c.h, h: c.w }, oh, ow);
    }
    return clampCrop({ x: c.y, y: ow - (c.x + c.w), w: c.h, h: c.w }, oh, ow);
  }

  function flipCropX(rect, ow, oh) {
    var c = clampCrop(rect, ow, oh);
    return clampCrop({ x: ow - (c.x + c.w), y: c.y, w: c.w, h: c.h }, ow, oh);
  }

  function flipCropY(rect, ow, oh) {
    var c = clampCrop(rect, ow, oh);
    return clampCrop({ x: c.x, y: oh - (c.y + c.h), w: c.w, h: c.h }, ow, oh);
  }

  /* 픽셀 미세 조정 */
  function nudgeCrop(rect, field, delta, ratio, ow, oh) {
    var c = clampCrop(rect, ow, oh);
    var d = toInt(delta);
    if (field === 'x') return clampCrop({ x: c.x + d, y: c.y, w: c.w, h: c.h }, ow, oh);
    if (field === 'y') return clampCrop({ x: c.x, y: c.y + d, w: c.w, h: c.h }, ow, oh);

    if (field === 'w') {
      if (!ratio) return clampCrop({ x: c.x, y: c.y, w: clamp(c.w + d, 1, ow - c.x), h: c.h }, ow, oh);
      var sizeW = fitRatioInBox(clamp(c.w + d, 1, ow - c.x), oh - c.y, ratio);
      return clampCrop({ x: c.x, y: c.y, w: sizeW.w, h: sizeW.h }, ow, oh);
    }

    if (!ratio) return clampCrop({ x: c.x, y: c.y, w: c.w, h: clamp(c.h + d, 1, oh - c.y) }, ow, oh);
    var sizeH = fitRatioInBox(ow - c.x, clamp(c.h + d, 1, oh - c.y), ratio);
    return clampCrop({ x: c.x, y: c.y, w: sizeH.w, h: sizeH.h }, ow, oh);
  }

  /* 화면 좌표 → 이미지 좌표 */
  function displayToImage(px, py, scale) {
    var s = scale > 0 ? scale : 1;
    return { x: px / s, y: py / s };
  }

  /* 핸들/이동 판정 (좌표·tol 모두 이미지 좌표) */
  function hitHandle(crop, x, y, tol) {
    var c = crop;
    var right = c.x + c.w, bottom = c.y + c.h;
    if (x < c.x - tol || x > right + tol || y < c.y - tol || y > bottom + tol) return null;
    var nearT = Math.abs(y - c.y) <= tol;
    var nearB = Math.abs(y - bottom) <= tol;
    var nearL = Math.abs(x - c.x) <= tol;
    var nearR = Math.abs(x - right) <= tol;
    var key = '';
    if (nearT) key += 'n'; else if (nearB) key += 's';
    if (nearL) key += 'w'; else if (nearR) key += 'e';
    if (key) return key;
    if (x >= c.x && x <= right && y >= c.y && y <= bottom) return 'move';
    return null;
  }

  function cursorFor(handle) {
    if (!handle) return 'crosshair';
    if (handle === 'move') return 'move';
    if (handle === 'n' || handle === 's') return 'ns-resize';
    if (handle === 'e' || handle === 'w') return 'ew-resize';
    if ((handle.indexOf('n') >= 0 && handle.indexOf('w') >= 0) || (handle.indexOf('s') >= 0 && handle.indexOf('e') >= 0)) return 'nwse-resize';
    return 'nesw-resize';
  }

  /* 저장 파일명 */
  function outFileName(name, ext) {
    var raw = String(name === null || name === undefined ? '' : name).trim();
    var cleaned = raw.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim();
    var dot = cleaned.lastIndexOf('.');
    var base = dot > 0 ? cleaned.slice(0, dot) : (dot === 0 ? '' : cleaned);
    base = base.replace(/^\.+/, '').replace(/\.+$/, '').trim().slice(0, 120);
    if (!base) base = 'image';
    return base + '-cropped.' + ext;
  }

  function formatInfo(mime) {
    return Object.prototype.hasOwnProperty.call(FORMATS, mime) ? FORMATS[mime] : FORMATS['image/png'];
  }

  function extFor(mime) { return formatInfo(mime).ext; }

  function qualityFor(mime, q) {
    if (!formatInfo(mime).quality) return undefined;
    return clamp(Math.round(Number(q) || 0), 10, 100) / 100;
  }

  function supportsQuality(mime) { return formatInfo(mime).quality; }

  /* 저장 결과 형식 확정: 브라우저가 요청 형식 대신 다른 형식을 돌려줄 때(Safari WebP 등) 확장자를 맞춘다 */
  function resolveSavedFormat(requestedMime, actualMime) {
    var req = Object.prototype.hasOwnProperty.call(FORMATS, requestedMime) ? requestedMime : 'image/png';
    var act = (actualMime && Object.prototype.hasOwnProperty.call(FORMATS, actualMime)) ? actualMime : req;
    var info = FORMATS[act];
    return { mime: act, ext: info.ext, label: info.label, fellBack: act !== req };
  }

  /* 캔버스 한도(모바일 Safari 포함 약 1,670만 화소/한 변 8192px)에 맞춘 출력 크기 */
  var MAX_CANVAS_AREA = 16777216;
  var MAX_CANVAS_SIDE = 8192;

  function planOutput(w, h, maxArea, maxSide) {
    var areaLimit = maxArea === undefined ? MAX_CANVAS_AREA : maxArea;
    var sideLimit = maxSide === undefined ? MAX_CANVAS_SIDE : maxSide;
    var W = Math.max(1, Math.round(w));
    var H = Math.max(1, Math.round(h));
    var f = 1;
    if (areaLimit > 0 && W * H > areaLimit) f = Math.sqrt(areaLimit / (W * H));
    if (sideLimit > 0 && Math.max(W, H) * f > sideLimit) f = Math.min(f, sideLimit / Math.max(W, H));
    if (f >= 1) return { w: W, h: H, scale: 1, scaled: false };
    return {
      w: Math.max(1, Math.floor(W * f)),
      h: Math.max(1, Math.floor(H * f)),
      scale: f,
      scaled: true
    };
  }

  return {
    PRESET_RATIOS: PRESET_RATIOS,
    clamp: clamp,
    normRotation: normRotation,
    orientedSize: orientedSize,
    clampCrop: clampCrop,
    fullCrop: fullCrop,
    ratioOf: ratioOf,
    snapRatio: snapRatio,
    fitRatioInBox: fitRatioInBox,
    fitRatio: fitRatio,
    maxRatioCrop: maxRatioCrop,
    resizeCrop: resizeCrop,
    rotateCrop: rotateCrop,
    flipCropX: flipCropX,
    flipCropY: flipCropY,
    nudgeCrop: nudgeCrop,
    displayToImage: displayToImage,
    hitHandle: hitHandle,
    cursorFor: cursorFor,
    outFileName: outFileName,
    formatInfo: formatInfo,
    extFor: extFor,
    qualityFor: qualityFor,
    supportsQuality: supportsQuality,
    resolveSavedFormat: resolveSavedFormat,
    MAX_CANVAS_AREA: MAX_CANVAS_AREA,
    MAX_CANVAS_SIDE: MAX_CANVAS_SIDE,
    planOutput: planOutput
  };
})();

if (typeof globalThis !== 'undefined') globalThis.CropCore = CropCore;
if (typeof module !== 'undefined' && module.exports) module.exports = CropCore;

/* ============================================================
   2) 화면 · 편집기 (브라우저에서만 실행)
   ============================================================ */
(function () {
  if (typeof document === 'undefined') return;

  var $ = function (id) { return document.getElementById(id); };
  var el = {};
  var state = {
    bitmap: null,
    name: '',
    naturalW: 0,
    naturalH: 0,
    matrix: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 },
    oriented: { w: 0, h: 0 },
    crop: { x: 0, y: 0, w: 0, h: 0 },
    preset: 'free',
    displayScale: 1,
    displayW: 0,
    displayH: 0,
    hasAlpha: false,
    isIOS: false,
    drag: null,
    lastGoodCrop: null,
    busy: false,
    supportsWebp: true
  };

  /* ---------- 2D 행렬 유틸 ---------- */
  function identity() { return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }; }

  function multiply(t, m) {
    return {
      a: t.a * m.a + t.c * m.b,
      b: t.b * m.a + t.d * m.b,
      c: t.a * m.c + t.c * m.d,
      d: t.b * m.c + t.d * m.d,
      e: t.a * m.e + t.c * m.f + t.e,
      f: t.b * m.e + t.d * m.f + t.f
    };
  }

  function boundsOf(m, w, h) {
    var pts = [[0, 0], [w, 0], [0, h], [w, h]];
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach(function (p) {
      var x = m.a * p[0] + m.c * p[1] + m.e;
      var y = m.b * p[0] + m.d * p[1] + m.f;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
    });
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  function orientationOf(m) {
    var det = m.a * m.d - m.b * m.c;
    var deg = Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI);
    deg = ((deg % 360) + 360) % 360;
    return { rotation: deg, mirrored: det < 0 };
  }

  /* ---------- 알림 ---------- */
  var toastTimer = null;
  function toast(message, isError) {
    el.toast.textContent = message;
    el.toast.classList.toggle('err', !!isError);
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
  }

  function setStatus(message, kind) {
    if (!message) { el.status.hidden = true; el.status.className = 'status'; return; }
    el.status.className = 'status' + (kind ? ' ' + kind : '');
    el.status.hidden = false;
    el.status.querySelector('.status-text').textContent = message;
  }

  /* ---------- 이미지 불러오기 ---------- */
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () {
        return createImageBitmap(file).catch(function () { return loadViaImage(file); });
      });
    }
    return loadViaImage(file);
  }

  /* createImageBitmap을 못 쓰는 브라우저용 폴백.
     브라우저가 <img>를 그릴 때 EXIF 방향을 이미 반영하므로 여기서 회전을 더하지 않는다(회전 0). */
  function loadViaImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        URL.revokeObjectURL(url);
        if (c.width && c.height) resolve(c); else reject(new Error('empty image'));
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('decode'));
      };
      img.src = url;
    });
  }

  function openFile(file) {
    if (!file) return;
    var looksImage = (file.type && file.type.indexOf('image/') === 0) ||
      /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '');
    if (!looksImage) {
      toast('이미지 파일만 열 수 있습니다.', true);
      return;
    }

    setStatus('사진을 불러오는 중…');
    el.stageEmpty.hidden = false;

    loadBitmap(file).then(function (bitmap) {
      if (!bitmap || !bitmap.width || !bitmap.height) throw new Error('empty image');

      state.bitmap = bitmap;
      state.naturalW = bitmap.width;
      state.naturalH = bitmap.height;
      state.name = file.name || (file.type && file.type.indexOf('image/') === 0 ? 'image.png' : 'image');
      state.matrix = identity();
      state.oriented = { w: bitmap.width, h: bitmap.height };
      state.crop = CropCore.fullCrop(bitmap.width, bitmap.height);
      state.preset = 'free';
      state.drag = null;
      state.lastGoodCrop = null;

      detectAlpha(bitmap).then(function (hasAlpha) {
        state.hasAlpha = hasAlpha;
        updateAlphaHint();
      });

      el.drop.hidden = true;
      el.editorArea.hidden = false;
      el.fileName.textContent = state.name;
      el.fileDims.textContent = state.naturalW + ' × ' + state.naturalH + 'px';
      el.stageEmpty.hidden = true;

      setPresetUI('free');
      buildOriented();
      layout();
      syncCropInputs();
      updateTransformHint();
      updateOutputInfo();
      setStatus('사진을 불러왔습니다 · ' + state.naturalW + ' × ' + state.naturalH + 'px', 'ok');
      setTimeout(function () { setStatus(''); }, 2200);
      scheduleEstimate();
    }).catch(function () {
      el.stageEmpty.hidden = true;
      el.drop.hidden = false;
      el.editorArea.hidden = true;
      setStatus('');
      toast('사진을 여는 데 실패했습니다. 다른 파일로 시도해 주세요.', true);
    });
  }

  function detectAlpha(bitmap) {
    return new Promise(function (resolve) {
      try {
        var w = Math.min(80, bitmap.width), h = Math.min(80, bitmap.height);
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        var ctx = c.getContext('2d');
        ctx.drawImage(bitmap, 0, 0, w, h);
        var data = ctx.getImageData(0, 0, w, h).data;
        for (var i = 3; i < data.length; i += 4) {
          if (data[i] < 250) { resolve(true); return; }
        }
        resolve(false);
      } catch (e) { resolve(false); }
    });
  }

  function updateAlphaHint() {
    var f = CropCore.formatInfo(el.format.value);
    el.alphaHint.hidden = !(state.hasAlpha && f.ext === 'jpg');
  }

  /* ---------- 방향(회전·반전) ---------- */
  function buildOriented() {
    var b = boundsOf(state.matrix, state.naturalW, state.naturalH);
    state.oriented = {
      w: Math.max(1, Math.round(b.maxX - b.minX)),
      h: Math.max(1, Math.round(b.maxY - b.minY))
    };
    state.crop = CropCore.clampCrop(state.crop, state.oriented.w, state.oriented.h);
  }

  function rotate(dir) {
    if (!state.bitmap) return;
    var ow = state.oriented.w, oh = state.oriented.h;
    state.crop = CropCore.rotateCrop(state.crop, dir, ow, oh);
    var t = dir === 'cw'
      ? { a: 0, b: 1, c: -1, d: 0, e: oh, f: 0 }
      : { a: 0, b: -1, c: 1, d: 0, e: 0, f: ow };
    state.matrix = multiply(t, state.matrix);
    buildOriented();
    layout();
    syncCropInputs();
    updateTransformHint();
    updateOutputInfo();
    scheduleEstimate();
  }

  function flip(axis) {
    if (!state.bitmap) return;
    var ow = state.oriented.w, oh = state.oriented.h;
    if (axis === 'h') {
      state.crop = CropCore.flipCropX(state.crop, ow, oh);
      state.matrix = multiply({ a: -1, b: 0, c: 0, d: 1, e: ow, f: 0 }, state.matrix);
    } else {
      state.crop = CropCore.flipCropY(state.crop, ow, oh);
      state.matrix = multiply({ a: 1, b: 0, c: 0, d: -1, e: 0, f: oh }, state.matrix);
    }
    buildOriented();
    layout();
    syncCropInputs();
    updateTransformHint();
    updateOutputInfo();
    scheduleEstimate();
  }

  function resetAll() {
    if (!state.bitmap) return;
    state.matrix = identity();
    state.oriented = { w: state.naturalW, h: state.naturalH };
    state.crop = CropCore.fullCrop(state.naturalW, state.naturalH);
    state.preset = 'free';
    setPresetUI('free');
    layout();
    syncCropInputs();
    updateTransformHint();
    updateOutputInfo();
    scheduleEstimate();
  }

  function updateTransformHint() {
    var o = orientationOf(state.matrix);
    var parts = ['회전 ' + o.rotation + '°'];
    parts.push(o.mirrored ? '반전(거울) 적용' : '반전 없음');
    parts.push('편집 화면 ' + state.oriented.w + ' × ' + state.oriented.h + 'px');
    el.transformHint.textContent = parts.join(' · ');
  }

  /* ---------- 레이아웃·그리기 ---------- */
  function layout() {
    if (!state.bitmap) return;
    var ow = state.oriented.w, oh = state.oriented.h;
    var stageW = el.stage.clientWidth - 2 * parseFloat(getComputedStyle(el.stage).paddingLeft || '0') - 2;
    var stageH = Math.max(220, Math.min(Math.round(window.innerHeight * 0.62), 660));
    var scale = Math.min(stageW / ow, stageH / oh, 1);
    if (!isFinite(scale) || scale <= 0) scale = 0.1;

    var dw = Math.max(32, Math.round(ow * scale));
    var dh = Math.max(32, Math.round(oh * scale));
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    state.displayScale = dw / ow;
    state.displayW = dw;
    state.displayH = dh;

    el.stageCanvas.style.width = dw + 'px';
    el.stageCanvas.style.height = dh + 'px';
    el.stageCanvas.width = Math.max(1, Math.round(dw * dpr));
    el.stageCanvas.height = Math.max(1, Math.round(dh * dpr));

    var ctx = el.stageCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.stageCanvas.width, el.stageCanvas.height);
    var s = state.displayScale * dpr;
    var m = state.matrix;
    ctx.setTransform(m.a * s, m.b * s, m.c * s, m.d * s, m.e * s, m.f * s);
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.bitmap, 0, 0, state.naturalW, state.naturalH);

    el.overlay.style.left = el.stageCanvas.offsetLeft + 'px';
    el.overlay.style.top = el.stageCanvas.offsetTop + 'px';
    el.overlay.style.width = dw + 'px';
    el.overlay.style.height = dh + 'px';
    el.overlay.width = Math.max(1, Math.round(dw * dpr));
    el.overlay.height = Math.max(1, Math.round(dh * dpr));

    drawOverlay();
  }

  var HANDLE_SIZE = 9;
  function handlePoints(c) {
    var s = state.displayScale;
    var x = c.x * s, y = c.y * s, w = c.w * s, h = c.h * s;
    return {
      nw: [x, y], n: [x + w / 2, y], ne: [x + w, y],
      e: [x + w, y + h / 2], se: [x + w, y + h], s: [x + w / 2, y + h],
      sw: [x, y + h], w: [x, y + h / 2]
    };
  }

  function drawOverlay() {
    if (!state.bitmap) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    var ctx = el.overlay.getContext('2d');
    var dw = state.displayW, dh = state.displayH;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, el.overlay.width, el.overlay.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    var s = state.displayScale;
    var c = state.crop;
    var X = c.x * s, Y = c.y * s, W = Math.max(1, c.w * s), H = Math.max(1, c.h * s);

    /* 바깥 어둡게 */
    ctx.fillStyle = 'rgba(7, 12, 22, .55)';
    ctx.beginPath();
    ctx.rect(0, 0, dw, dh);
    ctx.rect(X, Y, W, H);
    ctx.fill('evenodd');

    /* 테두리 */
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(X + 0.75, Y + 0.75, Math.max(1, W - 1.5), Math.max(1, H - 1.5));

    /* 삼분할 안내선 */
    ctx.save();
    ctx.beginPath();
    ctx.rect(X, Y, W, H);
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, .32)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var i = 1; i <= 2; i++) {
      ctx.moveTo(X + (W * i / 3), Y);
      ctx.lineTo(X + (W * i / 3), Y + H);
      ctx.moveTo(X, Y + (H * i / 3));
      ctx.lineTo(X + W, Y + (H * i / 3));
    }
    ctx.stroke();
    ctx.restore();

    /* 핸들 */
    var pts = handlePoints(c);
    Object.keys(pts).forEach(function (key) {
      var p = pts[key];
      var half = HANDLE_SIZE / 2;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#0d9488';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(p[0] - half, p[1] - half, HANDLE_SIZE, HANDLE_SIZE);
      ctx.fill();
      ctx.stroke();
    });

    /* 크기 라벨 */
    var label = c.w + ' × ' + c.h;
    ctx.font = '600 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    var tw = ctx.measureText(label).width;
    var lx = clampBox(X + 4, 2, dw - tw - 12);
    var ly = Y - 24 >= 2 ? Y - 24 : Y + 6;
    ctx.fillStyle = 'rgba(15, 23, 42, .82)';
    roundRect(ctx, lx, ly, tw + 12, 19, 5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, lx + 6, ly + 10);

    function clampBox(v, lo, hi) { return Math.min(Math.max(v, lo), Math.max(lo, hi)); }
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  /* ---------- 포인터 조작 ---------- */
  function pointerToImage(ev) {
    var rect = el.overlay.getBoundingClientRect();
    var p = CropCore.displayToImage(ev.clientX - rect.left, ev.clientY - rect.top, state.displayScale);
    return {
      x: CropCore.clamp(p.x, 0, state.oriented.w),
      y: CropCore.clamp(p.y, 0, state.oriented.h)
    };
  }

  function onPointerDown(ev) {
    if (!state.bitmap) return;
    if (ev.button !== undefined && ev.button !== 0) return;
    var p = pointerToImage(ev);
    var tol = 10 / Math.max(state.displayScale, 0.0001);
    var hit = CropCore.hitHandle(state.crop, p.x, p.y, tol);
    var ratio = CropCore.ratioOf(state.preset);

    state.lastGoodCrop = { x: state.crop.x, y: state.crop.y, w: state.crop.w, h: state.crop.h };

    if (hit === 'move') {
      state.drag = { mode: 'move', startX: p.x, startY: p.y, crop: { x: state.crop.x, y: state.crop.y, w: state.crop.w, h: state.crop.h } };
      el.stage.classList.add('is-dragging');
    } else if (hit) {
      state.drag = { mode: 'resize', handle: hit, start: { x: state.crop.x, y: state.crop.y, w: state.crop.w, h: state.crop.h } };
      el.stage.classList.add('is-dragging');
    } else {
      state.drag = { mode: 'new', anchor: p, ratio: ratio, start: { x: p.x, y: p.y, w: 1, h: 1 } };
      state.crop = CropCore.clampCrop({ x: p.x, y: p.y, w: 1, h: 1 }, state.oriented.w, state.oriented.h);
      el.stage.classList.add('is-dragging');
    }

    if (el.overlay.setPointerCapture) {
      try { el.overlay.setPointerCapture(ev.pointerId); } catch (e) { /* 무시 */ }
    }
    if (ev.cancelable) ev.preventDefault();
    drawOverlay();
  }

  function onPointerMove(ev) {
    var p = pointerToImage(ev);

    if (!state.drag) {
      var tol = 10 / Math.max(state.displayScale, 0.0001);
      var hit = CropCore.hitHandle(state.crop, p.x, p.y, tol);
      el.overlay.style.cursor = CropCore.cursorFor(hit);
      return;
    }

    var d = state.drag;
    if (d.mode === 'move') {
      var dx = p.x - d.startX, dy = p.y - d.startY;
      var w = d.crop.w, h = d.crop.h;
      state.crop = {
        x: CropCore.clamp(d.crop.x + dx, 0, state.oriented.w - w),
        y: CropCore.clamp(d.crop.y + dy, 0, state.oriented.h - h),
        w: w, h: h
      };
    } else if (d.mode === 'resize') {
      state.crop = CropCore.resizeCrop(d.start, d.handle, p.x, p.y, CropCore.ratioOf(state.preset), state.oriented.w, state.oriented.h);
    } else {
      var handle = (p.y < d.anchor.y ? 'n' : 's') + (p.x < d.anchor.x ? 'w' : 'e');
      state.crop = CropCore.resizeCrop(d.start, handle, p.x, p.y, d.ratio, state.oriented.w, state.oriented.h);
    }

    if (ev.cancelable) ev.preventDefault();
    syncCropInputs();
    drawOverlay();
    updateOutputInfo();
  }

  function onPointerUp() {
    if (!state.drag) return;
    var wasNew = state.drag.mode === 'new';
    state.drag = null;
    el.stage.classList.remove('is-dragging');

    var c = state.crop;
    if (wasNew && c.w * c.h < 64 && state.lastGoodCrop) {
      state.crop = CropCore.clampCrop(state.lastGoodCrop, state.oriented.w, state.oriented.h);
    }

    state.crop = CropCore.clampCrop(state.crop, state.oriented.w, state.oriented.h);
    syncCropInputs();
    drawOverlay();
    updateOutputInfo();
    scheduleEstimate();
  }

  /* ---------- UI 동기화 ---------- */
  function syncCropInputs() {
    el.cropX.value = state.crop.x;
    el.cropY.value = state.crop.y;
    el.cropW.value = state.crop.w;
    el.cropH.value = state.crop.h;
    el.cropX.max = Math.max(0, state.oriented.w - state.crop.w);
    el.cropY.max = Math.max(0, state.oriented.h - state.crop.h);
    el.cropW.max = state.oriented.w;
    el.cropH.max = state.oriented.h;
  }

  function updateOutputInfo() {
    var c = state.crop;
    var out = planCrop();
    el.outSize.textContent = out.w + ' × ' + out.h + 'px';
    el.sizeHint.hidden = !out.scaled;
    if (out.scaled) {
      el.sizeHint.textContent = '결과가 약 1,670만 화소를 넘어, 비율을 유지한 채 ' + out.w + ' × ' + out.h + 'px로 저장합니다. (iOS Safari 캔버스 한도 — 데스크톱은 원본 그대로 저장됩니다)';
    }
    if (!state.drag) el.outBytes.textContent = '계산 중…';
    el.outName.textContent = '저장 파일명 ' + fileOutName(el.format.value);
    updateAlphaHint();
  }

  function fileOutName(mime) {
    return CropCore.outFileName(state.name, CropCore.extFor(mime));
  }

  var estimateTimer = null;
  var estimateToken = 0;
  function scheduleEstimate() {
    clearTimeout(estimateTimer);
    estimateTimer = setTimeout(estimate, 320);
  }

  function estimate() {
    if (!state.bitmap || state.busy) return;
    var token = ++estimateToken;
    var mime = el.format.value;
    var quality = CropCore.qualityFor(mime, el.quality.value);
    var canvas = renderCrop(mime);
    var done = function (blob) {
      if (token !== estimateToken) return;
      if (!blob) { el.outBytes.textContent = '—'; return; }
      el.outBytes.textContent = bytesLabel(blob.size);
    };
    if (canvas.toBlob) canvas.toBlob(done, mime, quality);
    else done(null);
  }

  function bytesLabel(bytes) {
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
    return (bytes / (1024 * 1024)).toFixed(2) + 'MB';
  }

  /* 저장·미리보기 결과 캔버스 (데스크톱은 원본 해상도, iOS는 캔버스 한도 내) */
  function planCrop() {
    /* iOS·iPadOS Safari만 캔버스 면적/한 변 한도가 낮다. 데스크톱은 원본 해상도 그대로 저장. */
    if (!state.isIOS) return CropCore.planOutput(state.crop.w, state.crop.h, 0, 0);
    return CropCore.planOutput(state.crop.w, state.crop.h, CropCore.MAX_CANVAS_AREA, CropCore.MAX_CANVAS_SIDE);
  }

  function renderCrop(mime) {
    var c = state.crop;
    var out = planCrop();
    var kx = out.w / Math.max(1, c.w);
    var ky = out.h / Math.max(1, c.h);
    var canvas = document.createElement('canvas');
    canvas.width = out.w;
    canvas.height = out.h;
    var ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) ctx.imageSmoothingQuality = 'high';
    if (CropCore.formatInfo(mime).ext === 'jpg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    var m = state.matrix;
    ctx.setTransform(m.a * kx, m.b * kx, m.c * ky, m.d * ky,
                     (m.e - c.x) * kx, (m.f - c.y) * ky);
    ctx.drawImage(state.bitmap, 0, 0, state.naturalW, state.naturalH);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return canvas;
  }

  /* ---------- 저장 ---------- */
  function download(mime) {
    if (!state.bitmap || state.busy) return;
    var requested = mime;
    if (mime === 'image/webp' && !state.supportsWebp) {
      toast('이 브라우저는 WebP 저장을 지원하지 않아 PNG로 저장합니다.', true);
      mime = 'image/png';
    }
    state.busy = true;
    var quality = CropCore.qualityFor(mime, el.quality.value);
    var canvas = renderCrop(mime);
    var out = planCrop();

    var save = function (blob) {
      state.busy = false;
      if (!blob) {
        toast('저장에 실패했습니다. 형식을 바꿔 다시 시도해 주세요.', true);
        return;
      }
      /* 브라우저가 요청 형식 대신 다른 형식으로 인코딩했는지 실제 blob.type으로 확인 */
      var resolved = CropCore.resolveSavedFormat(requested, blob.type);
      var fileName = CropCore.outFileName(state.name, resolved.ext);
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
      if (resolved.fellBack) {
        toast(fileName + ' 저장 완료 — 이 브라우저는 ' + CropCore.formatInfo(requested).label +
          ' 저장을 지원하지 않아 ' + resolved.label + '로 저장했습니다.', true);
      } else {
        toast(fileName + ' 저장 완료 · ' + out.w + ' × ' + out.h + 'px (' + bytesLabel(blob.size) + ')');
      }
    };

    if (canvas.toBlob) canvas.toBlob(save, mime, quality);
    else {
      try {
        var data = canvas.toDataURL(mime, quality);
        var bin = atob(data.split(',')[1]);
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        save(new Blob([arr], { type: mime }));
      } catch (e) { state.busy = false; toast('저장에 실패했습니다.', true); }
    }
  }

  /* ---------- 비율 프리셋 ---------- */
  function setPresetUI(preset) {
    var chips = document.querySelectorAll('.chip[data-preset]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('is-active', chips[i].getAttribute('data-preset') === preset);
    }
  }

  function applyPreset(preset) {
    state.preset = preset;
    setPresetUI(preset);
    if (!state.bitmap) return;
    var ratio = CropCore.ratioOf(preset);
    if (!ratio) return;
    var full = state.crop.w === state.oriented.w && state.crop.h === state.oriented.h;
    state.crop = full
      ? CropCore.maxRatioCrop(ratio, state.oriented.w, state.oriented.h)
      : CropCore.fitRatio(state.crop, ratio, state.oriented.w, state.oriented.h);
    syncCropInputs();
    drawOverlay();
    updateOutputInfo();
    scheduleEstimate();
  }

  /* ---------- 입력 필드 ---------- */
  function applySizeField() {
    if (!state.bitmap) return;
    var ratio = CropCore.ratioOf(state.preset);
    var next = {
      x: numberOr(el.cropX.value, state.crop.x),
      y: numberOr(el.cropY.value, state.crop.y),
      w: numberOr(el.cropW.value, state.crop.w),
      h: numberOr(el.cropH.value, state.crop.h)
    };
    if (ratio) {
      var changedW = next.w !== state.crop.w;
      if (changedW) {
        var s = CropCore.fitRatioInBox(CropCore.clamp(next.w, 1, state.oriented.w), state.oriented.h, ratio);
        next.w = s.w; next.h = s.h;
      } else {
        var s2 = CropCore.fitRatioInBox(state.oriented.w, CropCore.clamp(next.h, 1, state.oriented.h), ratio);
        next.w = s2.w; next.h = s2.h;
      }
    }
    state.crop = CropCore.clampCrop(next, state.oriented.w, state.oriented.h);
    syncCropInputs();
    drawOverlay();
    updateOutputInfo();
    scheduleEstimate();
  }

  function numberOr(value, fallback) {
    var n = Math.round(Number(value));
    return isFinite(n) ? n : fallback;
  }

  /* ---------- 시작 ---------- */
  function init() {
    el.drop = $('drop');
    el.fileInput = $('fileInput');
    el.editorArea = $('editorArea');
    el.stage = $('stage');
    el.stageCanvas = $('stageCanvas');
    el.overlay = $('overlayCanvas');
    el.stageEmpty = $('stageEmpty');
    el.stageHint = $('stageHint');
    el.fileName = $('fileName');
    el.fileDims = $('fileDims');
    el.cropX = $('cropX');
    el.cropY = $('cropY');
    el.cropW = $('cropW');
    el.cropH = $('cropH');
    el.transformHint = $('transformHint');
    el.format = $('format');
    el.quality = $('quality');
    el.qualityValue = $('qualityValue');
    el.qualitySetting = $('qualitySetting');
    el.qualityHint = $('qualityHint');
    el.alphaHint = $('alphaHint');
    el.outSize = $('outSize');
    el.outBytes = $('outBytes');
    el.outName = $('outName');
    el.sizeHint = $('sizeHint');
    el.status = $('status');
    el.toast = $('toast');
    el.themeToggle = $('themeToggle');

    $('year').textContent = String(new Date().getFullYear());

    /* iOS·iPadOS 판별 (iPadOS 13+는 Mac으로 보고되므로 터치 여부로 구분) */
    var ua = (navigator && navigator.userAgent) || '';
    state.isIOS = /iPad|iPhone|iPod/.test(ua) ||
      (navigator && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    /* 테마 토글 (저장 없이 현재 세션에서만) */
    el.themeToggle.addEventListener('click', function () {
      var root = document.documentElement;
      var dark = root.getAttribute('data-theme') === 'dark';
      if (!root.getAttribute('data-theme')) {
        dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      }
      root.setAttribute('data-theme', dark ? 'light' : 'dark');
    });

    /* 파일 선택 */
    el.drop.addEventListener('click', function () { el.fileInput.click(); });
    el.drop.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.fileInput.click(); }
    });
    el.fileInput.addEventListener('change', function () {
      if (el.fileInput.files && el.fileInput.files[0]) openFile(el.fileInput.files[0]);
      el.fileInput.value = '';
    });
    $('changeBtn').addEventListener('click', function () { el.fileInput.click(); });

    /* 드래그 앤 드롭 */
    ['dragenter', 'dragover'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') < 0) return;
        e.preventDefault();
        el.drop.classList.add('is-drag');
      });
    });
    ['dragleave', 'drop'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        if (type === 'dragleave' && e.relatedTarget) return;
        el.drop.classList.remove('is-drag');
      });
    });
    document.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault();
      openFile(e.dataTransfer.files[0]);
    });
    document.addEventListener('dragover', function (e) {
      if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault();
    });

    /* 클립보드 붙여넣기 */
    document.addEventListener('paste', function (e) {
      if (!e.clipboardData) return;
      var items = e.clipboardData.items || [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            openFile(file);
            toast('붙여넣은 이미지를 열었습니다.');
            return;
          }
        }
      }
    });

    /* 비율 프리셋 */
    var chips = document.querySelectorAll('.chip[data-preset]');
    for (var i = 0; i < chips.length; i++) {
      chips[i].addEventListener('click', function () { applyPreset(this.getAttribute('data-preset')); });
    }

    /* 픽셀 입력 */
    [el.cropX, el.cropY, el.cropW, el.cropH].forEach(function (input) {
      input.addEventListener('change', applySizeField);
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); applySizeField(); input.blur(); }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          var step = e.shiftKey ? 10 : 1;
          input.value = Number(input.value || 0) + (e.key === 'ArrowUp' ? step : -step);
          applySizeField();
        }
      });
    });

    /* 미세 조정 버튼 */
    var nudges = document.querySelectorAll('[data-nudge]');
    for (var n = 0; n < nudges.length; n++) {
      nudges[n].addEventListener('click', function () {
        if (!state.bitmap) return;
        var field = this.getAttribute('data-nudge');
        var step = Number(this.getAttribute('data-step'));
        state.crop = CropCore.nudgeCrop(state.crop, field, step, CropCore.ratioOf(state.preset), state.oriented.w, state.oriented.h);
        syncCropInputs();
        drawOverlay();
        updateOutputInfo();
        scheduleEstimate();
      });
    }

    /* 회전·반전 */
    $('rotateLeft').addEventListener('click', function () { rotate('ccw'); });
    $('rotateRight').addEventListener('click', function () { rotate('cw'); });
    $('flipH').addEventListener('click', function () { flip('h'); });
    $('flipV').addEventListener('click', function () { flip('v'); });
    $('selectAll').addEventListener('click', function () {
      if (!state.bitmap) return;
      state.crop = CropCore.fullCrop(state.oriented.w, state.oriented.h);
      syncCropInputs(); drawOverlay(); updateOutputInfo(); scheduleEstimate();
    });
    $('resetAll').addEventListener('click', resetAll);

    /* 저장 설정 */
    el.format.addEventListener('change', function () {
      var mime = el.format.value;
      var hasQuality = CropCore.supportsQuality(mime);
      el.quality.disabled = !hasQuality;
      el.qualitySetting.style.opacity = hasQuality ? '' : '.55';
      el.qualityHint.textContent = hasQuality
        ? 'JPG·WebP에 적용됩니다. 화질이 중요하면 90 이상을 권장합니다.'
        : 'PNG는 무손실이라 품질 값이 적용되지 않습니다.';
      updateAlphaHint();
      updateOutputInfo();
      scheduleEstimate();
    });
    el.quality.addEventListener('input', function () {
      el.qualityValue.value = el.quality.value + '%';
      el.quality.style.setProperty('--fill', el.quality.value + '%');
      scheduleEstimate();
    });
    el.quality.style.setProperty('--fill', el.quality.value + '%');
    el.qualityValue.value = el.quality.value + '%';
    el.quality.disabled = !CropCore.supportsQuality(el.format.value);

    /* 저장 */
    $('downloadBtn').addEventListener('click', function () { download(el.format.value); });
    $('downloadPngBtn').addEventListener('click', function () { download('image/png'); });

    /* 포인터 */
    el.overlay.addEventListener('pointerdown', onPointerDown);
    el.overlay.addEventListener('pointermove', onPointerMove);
    el.overlay.addEventListener('pointerup', onPointerUp);
    el.overlay.addEventListener('pointercancel', onPointerUp);
    el.overlay.addEventListener('lostpointercapture', onPointerUp);

    /* WebP 지원 확인 */
    try {
      var test = document.createElement('canvas');
      test.width = test.height = 1;
      state.supportsWebp = test.toDataURL('image/webp').indexOf('data:image/webp') === 0;
    } catch (e) { state.supportsWebp = false; }
    if (!state.supportsWebp) {
      var opt = el.format.querySelector('option[value="image/webp"]');
      if (opt) { opt.disabled = true; opt.textContent = 'WebP (이 브라우저 미지원)'; }
    }

    /* 창 크기 변경 */
    var resizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () { if (state.bitmap) layout(); }, 120);
    });

    updateOutputInfo();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
