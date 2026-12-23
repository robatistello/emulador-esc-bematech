// O navegador recebe posições explícitas; CSS não decide as quebras do cupom.
(function (root) {
  const FONTS = {
    A: { cell: 12, height: 24, baseline: 21 },
    B: { cell: 9, height: 17, baseline: 16 },
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const QR_BORDER = 4;
  const FONT_FAMILY = "'Paper Mono', monospace";
  const FONT_FILES = [{ weight: '100 700', url: '/fonts/roboto-mono.woff2' }];

  let embeddedFontStyle = null;

  const qrcode = root.qrcode || require('./qrcode.js');

  function setAttributes(element, attributes) {
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
    return element;
  }

  function svgElement(name, attributes) {
    return setAttributes(document.createElementNS(SVG_NS, name), attributes);
  }

  // atob devolve um caractere por byte, que o modo Byte grava sem conversão.
  function qrMatrix(line) {
    const data = atob(line.data_base64);
    const mode = /^[0-9]+$/.test(data) ? 'Numeric' : /^[0-9A-Z $%*+\-.\/:]+$/.test(data) ? 'Alphanumeric' : 'Byte';

    const qr = qrcode(0, line.error_level);
    qr.addData(data, mode);
    qr.make();

    const count = qr.getModuleCount();
    const size = count + QR_BORDER * 2;
    const isDark = (row, column) => row >= 0 && row < count && column >= 0 && column < count && qr.isDark(row, column);

    return Array.from({ length: size }, (_, row) =>
      Array.from({ length: size }, (_, column) => (isDark(row - QR_BORDER, column - QR_BORDER) ? '1' : '0')).join(''),
    );
  }

  // Larguras de barra, espaço, barra... dos valores 0 a 106 do Code 128.
  const CODE128 = (
    '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 ' +
    '113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 ' +
    '113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 ' +
    '241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 ' +
    '211232 2331112'
  ).split(' ');
  const CODE128_START_B = 104;
  const CODE128_START_C = 105;
  const CODE128_STOP = 106;

  // A Bematech escolhe o conjunto sozinha: C (pares de dígitos) quando os dados são só
  // dígitos em quantidade par, e B nos demais casos.
  function code128Modules(data) {
    let values;
    if (/^([0-9]{2})+$/.test(data)) {
      values = [CODE128_START_C, ...data.match(/../g).map(Number)];
    } else if (/^[\x20-\x7f]+$/.test(data)) {
      values = [CODE128_START_B, ...Array.from(data, (char) => char.charCodeAt(0) - 32)];
    } else {
      throw Error('o Code 128 aceita só letras, dígitos e símbolos ASCII.');
    }

    const check = values.reduce((sum, value, index) => sum + value * (index || 1), 0) % 103;
    return [...values, check, CODE128_STOP]
      .map((value) => Array.from(CODE128[value], (width, index) => (index % 2 ? '0' : '1').repeat(width)).join(''))
      .join('');
  }

  function darkRuns(rowCount, columnCount, isDark) {
    const runs = [];
    for (let y = 0; y < rowCount; y++) {
      for (let x = 0; x < columnCount; x++) {
        if (!isDark(y, x)) {
          continue;
        }
        const start = x;
        while (x + 1 < columnCount && isDark(y, x + 1)) {
          x++;
        }
        runs.push({ x: start, y, width: x - start + 1 });
      }
    }
    return runs;
  }

  // Um ponto da impressora é um pixel do papel, como na altura do GS h.
  function layoutBarcode(line, paperWidth, offset, warnings) {
    let modules;
    try {
      modules = code128Modules(atob(line.data_base64));
    } catch (error) {
      warnings.push('Código de barras não gerado: ' + (error.message || error));
      return null;
    }

    let moduleWidth = line.module_width;
    if (modules.length * moduleWidth > paperWidth) {
      moduleWidth = paperWidth / modules.length;
      warnings.push('Código de barras mais largo que o papel; reduzido para caber.');
    }

    const x = offset(line.align, modules.length * moduleWidth);
    const marks = darkRuns(1, modules.length, (_, column) => modules[column] === '1').map((run) => ({
      x: x + run.x * moduleWidth,
      y: 0,
      width: run.width * moduleWidth,
      height: line.height,
    }));
    return { chunks: [], width: paperWidth, height: line.height, marks, label: 'Código de barras' };
  }

  // ESC * 33: cada coluna tem 3 bytes, do topo para baixo, com o bit mais alto em cima.
  function layoutImage(line, paperWidth, offset) {
    const data = atob(line.data_base64);
    const x = offset(line.align, line.width);
    const isDark = (y, column) => (data.charCodeAt(column * 3 + (y >> 3)) >> (7 - (y & 7))) & 1;
    const marks = darkRuns(24, line.width, isDark).map((run) => ({ ...run, x: x + run.x, height: 1 }));
    return { chunks: [], width: paperWidth, height: 24, marks, label: 'Imagem' };
  }

  function withBarcodeText(lines) {
    return lines.flatMap((line) =>
      line.type === 'barcode' && line.show_text
        ? [line, { align: line.align, spans: [{ text: atob(line.data_base64), font: 'A' }], spacing: FONTS.A.height }]
        : [line],
    );
  }

  function layoutPaper(lines, warnings = []) {
    const paperWidth = 48 * FONTS.A.cell;
    const rows = [];
    const offset = (align, width) =>
      align === 'center' ? (paperWidth - width) / 2 : align === 'right' ? paperWidth - width : 0;

    for (const line of withBarcodeText(lines)) {
      if (line.type === 'barcode' || line.type === 'image') {
        const row =
          line.type === 'barcode'
            ? layoutBarcode(line, paperWidth, offset, warnings)
            : layoutImage(line, paperWidth, offset);
        if (row) {
          rows.push(row);
        }
        continue;
      }

      if (line.type === 'qr') {
        let matrix;
        try {
          matrix = qrMatrix(line);
        } catch (error) {
          // A biblioteca sinaliza capacidade excedida com um texto, não com um tipo de erro.
          warnings.push(
            /overflow/i.test(String(error))
              ? 'QR code não gerado: conteúdo excede a capacidade do QR code para este nível de correção.'
              : 'QR code não gerado: ' + (error.message || error),
          );
          continue;
        }

        const moduleSize = Math.min(line.module_size, (paperWidth * 0.4) / matrix.length);
        const size = matrix.length * moduleSize;
        rows.push({
          chunks: [],
          width: paperWidth,
          height: size,
          qr: { matrix, moduleSize, size, x: offset(line.align, size) },
        });
        continue;
      }

      let chunks = [];
      let used = 0;

      function finish() {
        const glyphHeight = Math.max(FONTS.A.height, ...chunks.map((chunk) => chunk.glyphHeight));
        const x = offset(line.align, used);

        for (const chunk of chunks) {
          chunk.x += x;
        }
        rows.push({ chunks, width: paperWidth, glyphHeight, height: Math.max(glyphHeight, line.spacing ?? 30) });

        chunks = [];
        used = 0;
      }

      for (const span of line.spans) {
        const font = FONTS[span.font] || FONTS.A;
        const cell = font.cell * (span.width || 1);
        const glyphHeight = font.height * (span.height || 1);
        const baseline = font.baseline * (span.height || 1);
        const chars = Array.from(span.text);

        let cursor = 0;
        while (cursor < chars.length) {
          let capacity = Math.floor((paperWidth - used) / cell);
          if (capacity === 0) {
            finish();
            capacity = Math.floor(paperWidth / cell);
          }

          const count = Math.min(capacity, chars.length - cursor);
          chunks.push({
            ...span,
            text: chars.slice(cursor, cursor + count).join(''),
            x: used,
            dotWidth: count * cell,
            glyphHeight,
            baseline,
          });

          used += count * cell;
          cursor += count;
        }
      }

      finish();
    }

    return rows;
  }

  function renderQr(svg, { matrix, moduleSize, size, x }) {
    let path = '';
    for (let y = 0; y < matrix.length; y++) {
      for (let column = 0; column < matrix[y].length; column++) {
        if (matrix[y][column] === '1') {
          path += `M${x + column * moduleSize} ${y * moduleSize}h${moduleSize}v${moduleSize}h${-moduleSize}z`;
        }
      }
    }

    svg.classList.add('paper-qr');
    svg.setAttribute('aria-label', 'QR code');
    svg.append(svgElement('rect', { x, y: 0, width: size, height: size, fill: '#fff' }));
    svg.append(svgElement('path', { d: path, fill: '#000', 'shape-rendering': 'crispEdges' }));
  }

  function renderMarks(svg, { marks, label }) {
    const path = marks.map(({ x, y, width, height }) => `M${x} ${y}h${width}v${height}h${-width}z`).join('');
    svg.setAttribute('aria-label', label);
    svg.append(svgElement('path', { d: path, fill: '#000', 'shape-rendering': 'crispEdges' }));
  }

  function renderText(svg, row) {
    svg.setAttribute('aria-label', row.chunks.map((chunk) => chunk.text).join(''));

    for (const chunk of row.chunks) {
      const top = row.glyphHeight - chunk.glyphHeight;

      const text = svgElement('text', {
        x: chunk.x,
        y: top + chunk.baseline,
        'font-family': FONT_FAMILY,
        'font-size': chunk.glyphHeight,
        'font-weight': chunk.bold ? '700' : '400',
        fill: '#171717',
        'font-style': chunk.italic ? 'italic' : 'normal',
        textLength: chunk.dotWidth,
        lengthAdjust: 'spacingAndGlyphs',
        'xml:space': 'preserve',
      });
      text.style.whiteSpace = 'pre';
      text.textContent = chunk.text;
      svg.append(text);

      if (chunk.underline) {
        const y = top + chunk.glyphHeight - 1;
        svg.append(
          svgElement('line', {
            x1: chunk.x,
            x2: chunk.x + chunk.dotWidth,
            y1: y,
            y2: y,
            stroke: '#171717',
            'stroke-width': 1,
          }),
        );
      }
    }
  }

  function renderPaper(container, lines) {
    const warnings = [];
    container.replaceChildren();

    for (const row of layoutPaper(lines, warnings)) {
      const svg = svgElement('svg', { viewBox: `0 0 ${row.width} ${row.height}`, class: 'paper-row', role: 'img' });

      if (row.qr) {
        renderQr(svg, row.qr);
      } else if (row.marks) {
        renderMarks(svg, row);
      } else {
        renderText(svg, row);
      }

      container.append(svg);
    }

    return warnings;
  }

  function toBase64(bytes) {
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  }

  async function fontFaceRule({ weight, url }) {
    const response = await fetch(url);
    if (!response.ok) {
      throw Error('Não foi possível carregar a fonte do papel.');
    }

    const data = toBase64(new Uint8Array(await response.arrayBuffer()));
    return `@font-face{font-family:'Paper Mono';font-weight:${weight};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
  }

  // Um SVG aberto como imagem não enxerga as fontes da página nem busca arquivos
  // externos; a fonte precisa ir dentro dele, codificada.
  function fontStyle() {
    embeddedFontStyle ??= Promise.all(FONT_FILES.map(fontFaceRule))
      .then((rules) => rules.join(''))
      .catch((error) => {
        embeddedFontStyle = null;
        throw error;
      });

    return embeddedFontStyle;
  }

  async function paperPng(container, margin = 24) {
    const page = document.createElementNS(SVG_NS, 'svg');
    let width = 0;
    let height = margin;

    for (const row of container.querySelectorAll('svg.paper-row')) {
      const [, , rowWidth, rowHeight] = row.getAttribute('viewBox').split(' ').map(Number);
      page.append(setAttributes(row.cloneNode(true), { x: margin, y: height, width: rowWidth, height: rowHeight }));

      width = Math.max(width, rowWidth + margin * 2);
      height += rowHeight;
    }
    height += margin;

    const style = document.createElementNS(SVG_NS, 'style');
    style.textContent = await fontStyle();

    page.prepend(style, svgElement('rect', { width: '100%', height: '100%', fill: '#fffdf4' }));
    setAttributes(page, { xmlns: SVG_NS, width, height, viewBox: `0 0 ${width} ${height}` });

    const svgText = new XMLSerializer().serializeToString(page);
    const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));

    return new Promise((resolve, reject) => {
      const fail = () => {
        URL.revokeObjectURL(url);
        reject(Error('Não foi possível gerar a imagem.'));
      };

      const image = new Image();
      image.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(image, 0, 0);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(Error('Não foi possível gerar a imagem.'))),
          'image/png',
        );
      };
      image.onerror = fail;
      image.src = url;
    });
  }

  root.layoutPaper = layoutPaper;
  root.renderPaper = renderPaper;
  root.paperPng = paperPng;

  if (typeof module !== 'undefined') {
    module.exports = { layoutPaper, qrMatrix, code128Modules };
  }
})(typeof window !== 'undefined' ? window : globalThis);
