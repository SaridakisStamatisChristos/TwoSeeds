/**
 * Draws the map on the graphics card. One shader works out, for every pixel,
 * which hex it is in and how to ink it, so thousands of tiles cost almost nothing.
 *
 * The look is a colour print: each side is one ink, and the size of the
 * mark in a tile is the number of troops there. The shape of the mark is the
 * kind of unit: disc, block (wall), arrow (raiders) or ring (scouts).
 */
const VERTEX = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0, 1); }`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform highp usampler2D uNow, uBefore, uTerrain;
uniform vec2 uSize;        // canvas size in pixels
uniform vec2 uGrid;        // columns, rows
uniform vec3 uView;        // map x and y at the canvas centre, pixels per tile
uniform float uTurned;     // 1 on tall screens, where the map stands on its side
uniform float uBlend, uFamilies, uPulse, uWinter;
uniform vec3 uInks[4];
uniform vec3 uPaper, uSea, uLine;
out vec4 colour;
const float ROW = 0.8660254;

vec2 centre(ivec2 c) { return vec2(float(c.x) + 0.5 + 0.5 * float(c.y & 1), (float(c.y) + 0.6) * ROW); }
bool inside(ivec2 c) { return c.x >= 0 && c.y >= 0 && c.x < int(uGrid.x) && c.y < int(uGrid.y); }
uvec4 tile(ivec2 c) { return inside(c) ? texelFetch(uNow, c, 0) : uvec4(0); }

vec3 familyInk(float h, vec3 ink) {
  vec3 a = ink * 0.5, b = mix(ink, vec3(1), 0.45), c = mix(ink, ink.brg, 0.4);
  return h < 0.34 ? mix(a, ink, h * 3.0) : h < 0.67 ? mix(ink, b, (h - 0.34) * 3.0) : mix(b, c, (h - 0.67) * 3.0);
}

// Distance outside the mark for each kind of unit: disc, block (wall), arrow (raiders), ring (scouts).
float mark(vec2 v, float size, uint role) {
  if (role == 1u) return max(abs(v.x), abs(v.y)) - size * 0.88;
  if (role == 2u) return max(abs(v.x) * 0.866 + v.y * 0.5, -v.y) - size * 0.72;
  if (role == 3u) return abs(length(v) - size * 0.78) - size * 0.26;
  return length(v) - size;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) - uSize * 0.5;
  if (uTurned > 0.5) px = vec2(px.y, -px.x);
  vec2 p = uView.xy + px / uView.z;

  // Nearest and second-nearest tile centres: the line between them is the hex edge.
  int row = int(floor(p.y / ROW));
  ivec2 near = ivec2(0), next = ivec2(0);
  float d1 = 1e9, d2 = 1e9;
  for (int r = row - 1; r <= row + 1; r++) {
    int col = int(floor(p.x - 0.5 * float(r & 1)));
    for (int c = col - 1; c <= col + 1; c++) {
      ivec2 cell = ivec2(c, r);
      vec2 v = p - centre(cell);
      float d = dot(v, v);
      if (d < d1) { d2 = d1; next = near; d1 = d; near = cell; } else if (d < d2) { d2 = d; next = cell; }
    }
  }
  float pixel = 1.0 / uView.z;
  float edge = (d2 - d1) * 0.5;
  uvec4 here = tile(near), there = tile(next);

  if (here.r == 0u) {
    // Coast: a printed waterline just off the shore.
    colour = vec4(uSea, 1);
    if (there.r != 0u) colour.rgb = mix(uLine, uSea, smoothstep(0.10, 0.10 + pixel * 1.2, edge));
    return;
  }

  bool wild = here.r == 1u;
  vec3 paper = mix(uPaper, vec3(0.93, 0.97, 1.0), uWinter);
  vec3 ink = wild ? mix(uPaper, uLine, 0.42) : uInks[int(here.r) - 2];
  uint ground = texelFetch(uTerrain, near, 0).r;
  float troops = mix(float(texelFetch(uBefore, near, 0).g), float(here.g), uBlend);
  float full = clamp(troops / 130.0, 0.0, 1.0);
  float fill = ground == 3u ? 0.42 : ground == 2u ? 0.33 : 0.22;
  uint role = (here.a >> 5) & 3u;
  vec2 v = p - centre(near);
  vec2 upright = uTurned > 0.5 ? vec2(-v.y, v.x) : v; // marks stay the right way up on tall screens

  if (uFamilies > 0.5 && !wild) {
    colour = vec4(mix(paper, familyInk(float(here.b) / 255.0, ink), 0.62 + 0.38 * full), 1);
  } else {
    vec3 base = mix(paper, ink, wild ? fill * 0.45 : fill);
    if ((here.a & 128u) != 0u) base = mix(base, uSea, 0.75); // blessed or freshly supplied
    float size = 0.08 + 0.42 * sqrt(full);
    float inked = 1.0 - smoothstep(-pixel * 0.7, pixel * 0.7, mark(upright, size, wild ? 0u : role));
    colour = vec4(mix(base, ink, inked), 1);
    // Cut off from supply: the tile turns pale and striped.
    if ((here.a & 2u) != 0u && fract((p.x + p.y) * 2.0) < 0.5) colour.rgb = mix(colour.rgb, paper, 0.75);
    // Plague: dark specks.
    if ((here.a & 4u) != 0u) {
      vec2 speck = fract(p * 3.1) - 0.5;
      colour.rgb = mix(uLine, colour.rgb, smoothstep(0.24, 0.24 + pixel * 3.0, length(speck)));
    }
  }
  if ((here.a & 16u) != 0u) {
    // Roads run from tile to tile.
    float road = 1e9;
    for (int k = 0; k < 6; k++) {
      ivec2 c = near + (k == 0 ? ivec2(1, 0) : k == 1 ? ivec2(-1, 0) : ivec2((near.y & 1) - 1 + (k & 1), k < 4 ? -1 : 1));
      if ((tile(c).a & 16u) == 0u) continue;
      vec2 way = centre(c) - centre(near);
      road = min(road, length(v - way * clamp(dot(v, way), 0.0, 0.5)));
    }
    colour.rgb = mix(uLine, colour.rgb, smoothstep(0.10, 0.10 + pixel, road));
  }
  if ((here.a & 1u) != 0u) {
    float ring = smoothstep(0.30, 0.42, sqrt(d1));
    colour.rgb = mix(colour.rgb, paper, (1.0 - ring) * uPulse);
  }
  if ((here.a & 8u) != 0u && (there.a & 8u) == 0u) { // fort walls
    colour.rgb = mix(uLine, colour.rgb, smoothstep(0.2, 0.2 + pixel, edge));
  }
  if (there.r != here.r) {
    float width = there.r == 0u ? 0.05 : here.r == 1u || there.r == 1u ? 0.07 : 0.13;
    colour.rgb = mix(uLine, colour.rgb, smoothstep(width, width + pixel * 1.2, edge));
  }
}`;

export const COLOURS = {
  sides: [[35, 71, 197], [214, 40, 57], [8, 128, 106], [122, 48, 152]],
  paper: [255, 247, 224], sea: [255, 201, 49], line: [28, 18, 64], wild: [214, 200, 165],
};

export class MapView {
  /** Give `fixed` = [width, height] to draw at one size off screen, as the film does. */
  constructor(canvas, overlay, fixed = null) {
    this.canvas = canvas;
    this.overlay = overlay;
    this.fixed = fixed;
    this.winter = 0;
    this.pen = overlay.getContext('2d');
    this.gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
    if (!this.gl) throw new Error('no-webgl');
    this.zoom = 1;
    this.families = false;
    this.selected = -1;
    this.spot = null;
    this.blend = 1;
    this.setUp();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => { this.setUp(); if (this.map) { this.setMap(this.map); this.changed = true; } });
  }

  setUp() {
    const { gl } = this;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    this.at = (name) => gl.getUniformLocation(program, name);
    gl.bindVertexArray(gl.createVertexArray());
    this.textures = ['uNow', 'uBefore', 'uTerrain'].map((name, unit) => {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      gl.uniform1i(this.at(name), unit);
      return texture;
    });
    const paint = (name, rgb) => gl.uniform3f(this.at(name), rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
    gl.uniform3fv(this.at('uInks'), COLOURS.sides.flat().map((c) => c / 255));
    paint('uPaper', COLOURS.paper);
    paint('uSea', COLOURS.sea); paint('uLine', COLOURS.line);
  }

  setMap(map) {
    this.map = map;
    this.winter = 0;
    this.now = null;
    this.resetView();
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE2);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8UI, map.width, map.height, 0, gl.RED_INTEGER, gl.UNSIGNED_BYTE, map.terrain);
  }

  show(bytes, winter = false) {
    this.before = this.now ?? bytes;
    this.winterAim = winter ? 1 : 0;
    this.now = bytes;
    this.shownAt = performance.now();
    this.changed = true;
  }

  resetView() {
    this.zoom = 1;
    if (this.map) this.focus = [this.map.width / 2 + 0.25, this.map.height * 0.433 + 0.1];
  }

  resize() {
    const box = this.fixed ? { width: this.fixed[0], height: this.fixed[1] } : this.canvas.getBoundingClientRect();
    const ratio = this.fixed ? 1 : Math.min(2.5, window.devicePixelRatio || 1);
    this.css = [box.width, box.height];
    for (const c of [this.canvas, this.overlay]) {
      const w = Math.round(box.width * ratio), h = Math.round(box.height * ratio);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    }
    this.ratio = ratio;
    this.turned = box.height > box.width;
  }

  /** CSS pixels per tile at the current zoom. */
  get scale() {
    const long = this.map.width + 0.9, short = this.map.height * 0.866 + 0.5;
    const [w, h] = this.css;
    return (this.turned ? Math.min(w / short, h / long) : Math.min(w / long, h / short)) * this.zoom;
  }

  /** Where a point on the map appears on the canvas, in CSS pixels, and back again. */
  toScreen([x, y]) {
    const dx = (x - this.focus[0]) * this.scale, dy = (y - this.focus[1]) * this.scale;
    return this.turned ? [this.css[0] / 2 - dy, this.css[1] / 2 + dx] : [this.css[0] / 2 + dx, this.css[1] / 2 + dy];
  }

  toMap([sx, sy]) {
    const dx = (sx - this.css[0] / 2) / this.scale, dy = (sy - this.css[1] / 2) / this.scale;
    return this.turned ? [this.focus[0] + dy, this.focus[1] - dx] : [this.focus[0] + dx, this.focus[1] + dy];
  }

  centreOf(t) {
    const row = Math.floor(t / this.map.width);
    return [t % this.map.width + 0.5 + 0.5 * (row & 1), (row + 0.6) * 0.8660254];
  }

  tileAt(point) {
    const [x, y] = this.toMap(point);
    let best = -1, gap = 1;
    const row = Math.floor(y / 0.866);
    for (let r = row - 1; r <= row + 1; r++) {
      for (let c = Math.floor(x) - 1; c <= Math.floor(x) + 1; c++) {
        if (r < 0 || c < 0 || r >= this.map.height || c >= this.map.width) continue;
        const [cx, cy] = this.centreOf(r * this.map.width + c);
        const d = (cx - x) ** 2 + (cy - y) ** 2;
        if (d < gap) { gap = d; best = r * this.map.width + c; }
      }
    }
    return best >= 0 && this.map.terrain[best] ? best : -1;
  }

  zoomBy(factor, point = [this.css[0] / 2, this.css[1] / 2]) {
    const held = this.toMap(point);
    this.zoom = Math.max(1, Math.min(8, this.zoom * factor));
    const now = this.toMap(point);
    this.focus = [this.focus[0] + held[0] - now[0], this.focus[1] + held[1] - now[1]];
    this.keepInside();
  }

  panBy(dx, dy) {
    const a = this.toMap([0, 0]), b = this.toMap([dx, dy]);
    this.focus = [this.focus[0] - (b[0] - a[0]), this.focus[1] - (b[1] - a[1])];
    this.keepInside();
  }

  keepInside() {
    if (this.zoom <= 1.001) return this.resetView();
    const { width, height } = this.map, reach = (1 - 1 / this.zoom) / 2;
    const mid = [width / 2 + 0.25, height * 0.433 + 0.1];
    this.focus = this.focus.map((f, i) => {
      const slack = [width, height * 0.866][i] * reach + 1;
      return Math.max(mid[i] - slack, Math.min(mid[i] + slack, f));
    });
  }

  draw(time, smoothness) {
    if (!this.map || !this.now) return;
    const { gl, map } = this;
    this.resize();
    if (!this.css[0]) return;
    if (this.changed) {
      [this.now, this.before].forEach((bytes, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8UI, map.width, map.height, 0, gl.RGBA_INTEGER, gl.UNSIGNED_BYTE, bytes);
      });
      this.changed = false;
    }
    const blend = smoothness ? Math.min(1, (time - this.shownAt) / smoothness) : 1;
    this.winter += ((this.winterAim ?? 0) - this.winter) * 0.08;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.at('uWinter'), this.winter * 0.8);
    gl.uniform2f(this.at('uSize'), this.canvas.width, this.canvas.height);
    gl.uniform2f(this.at('uGrid'), map.width, map.height);
    gl.uniform3f(this.at('uView'), this.focus[0], this.focus[1], this.scale * this.ratio);
    gl.uniform1f(this.at('uTurned'), this.turned ? 1 : 0);
    gl.uniform1f(this.at('uBlend'), blend);
    gl.uniform1f(this.at('uFamilies'), this.families ? 1 : 0);
    gl.uniform1f(this.at('uPulse'), smoothness ? 0.85 * (1 - blend * 0.5) : 0.6);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.drawLabels(time);
  }

  /** Arrows from tiles to where they act, to show a tactic at work. */
  drawArrows(pairs) {
    const { pen } = this, rgb = (c) => `rgb(${c.join(' ')})`;
    const reach = Math.max(17, this.scale * 1.7), head = reach * 0.42, thick = Math.max(2, reach * 0.12);
    pen.lineCap = 'round';
    pen.beginPath();
    for (const [tile, to] of pairs) {
      const from = this.toScreen(this.centreOf(tile)), aim = this.toScreen(this.centreOf(to));
      const angle = Math.atan2(aim[1] - from[1], aim[0] - from[0]);
      const tip = [from[0] + Math.cos(angle) * reach, from[1] + Math.sin(angle) * reach];
      pen.moveTo(from[0], from[1]);
      pen.lineTo(tip[0], tip[1]);
      for (const side of [2.5, -2.5]) { pen.moveTo(tip[0], tip[1]); pen.lineTo(tip[0] + Math.cos(angle + side) * head, tip[1] + Math.sin(angle + side) * head); }
    }
    for (const [colour, width] of [[COLOURS.paper, thick + 3], [COLOURS.line, thick]]) {
      pen.strokeStyle = rgb(colour);
      pen.lineWidth = width;
      pen.stroke();
    }
  }

    drawLabels(time) {
    const { pen, map, ratio } = this;
    const rgb = (c) => `rgb(${c.join(' ')})`;
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, ...this.css);
    const size = Math.max(13, Math.min(19, this.scale * 1.5));
    pen.font = `700 ${size}px "Sofia Sans Extra Condensed", "Arial Narrow", sans-serif`;
    pen.textAlign = 'center';
    pen.lineJoin = 'round';
    map.cities.forEach((c, i) => {
      const [x, y] = this.toScreen(this.centreOf(c));
      const capital = this.capitals?.includes(c);
      const r = Math.max(3, this.scale * 0.5) * (capital ? 1.5 : 1);
      pen.fillStyle = rgb(COLOURS.line);
      pen.strokeStyle = rgb(COLOURS.paper);
      pen.lineWidth = 2;
      pen.beginPath();
      if (capital) {
        for (let k = 0; k < 10; k++) {
          const a = Math.PI * (k / 5 - 0.5), q = k % 2 ? r * 0.5 : r * 1.25;
          pen[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * q, y + Math.sin(a) * q);
        }
        pen.closePath();
      } else pen.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
      pen.stroke();
      pen.fill();
      const half = pen.measureText(map.names[i]).width / 2 + 4;
      const lx = Math.max(half, Math.min(this.css[0] - half, x));
      pen.lineWidth = 3.5;
      pen.strokeText(map.names[i], lx, y - r - 5);
      pen.fillText(map.names[i], lx, y - r - 5);
    });
    const circle = (tile, radius, width) => {
      const [x, y] = this.toScreen(this.centreOf(tile));
      for (const [colour, extra] of [[COLOURS.paper, 3], [COLOURS.line, 0]]) {
        pen.beginPath();
        pen.arc(x, y, radius, 0, 7);
        pen.lineWidth = width + extra;
        pen.strokeStyle = rgb(colour);
        pen.stroke();
      }
    };
    if (this.selected >= 0) circle(this.selected, Math.max(9, this.scale * 0.8), 2.5);
    if (this.spot?.pairs?.length) this.drawArrows(this.spot.pairs);
    if (this.spot?.tile >= 0 && time < this.spot.until) circle(this.spot.tile, this.spot.still ? 26 : 20 + ((time / 16) % 40) / 3, 3);
  }
}
