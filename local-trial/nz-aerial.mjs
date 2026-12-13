// One moving Web Mercator mosaic shared by the detailed terrain meshes.
// The atlas is north-up, just like the land-cover DataTexture.
import * as THREE from "./assets/three.module.js";

const side = 6;
const root = "https://lwv-linz.neilgordon.workers.dev/aerial/";
const links =
  '© <a href="https://www.linz.govt.nz/linz-copyright" target="_blank" rel="noopener">LINZ CC BY 4.0</a> © <a href="https://www.linz.govt.nz/data/linz-data/linz-basemaps/data-attribution" target="_blank" rel="noopener">Imagery Basemap contributors</a>';

export function mosaic({ lat, lon }, km, mode) {
  if (
    mode !== "hybrid" ||
    km > 65 ||
    lat < -49 ||
    lat > -33 ||
    lon < 165 ||
    lon >= 180
  )
    return null;
  const z = km > 13 ? 10 : km > 3.2 ? 12 : km > 0.8 ? 14 : 16,
    n = 2 ** z;
  const x = Math.round(n * (lon / 360 + 0.5)) - side / 2;
  const y =
    Math.round(
      (n * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2,
    ) -
    side / 2;
  return { z, n, x, y, key: [z, x, y].join("/") };
}

export class NZAerial {
  constructor() {
    this.texture = { value: null };
    this.bounds = { value: new THREE.Vector3() };
    this.credit = document.createElement("div");
    this.credit.id = "nzCredit";
    this.credit.hidden = true;
    this.credit.innerHTML = links;
    document.body.append(this.credit);
    document
      .querySelector("#dataCredits")
      ?.insertAdjacentHTML(
        "beforeend",
        "<p>New Zealand · " +
          links +
          ". At local scales Relief + land cover blends aerial photography into the terrain. Photographs may show historic snow. Choose Land cover or Weather3D relief to hide photography.</p>",
      );
  }
  attach(material, p) {
    if (p.west < 164 || p.west >= 180 || p.south < -50 || p.south > -32) return;
    const before = material.onBeforeCompile;
    material.userData.nzAerial = true;
    material.customProgramCacheKey = () => "nz-aerial-v1";
    material.onBeforeCompile = (shader) => {
      before.call(material, shader);
      shader.uniforms.nzImage = this.texture;
      shader.uniforms.nzAtlas = this.bounds;
      shader.uniforms.nzPatch = {
        value: new THREE.Vector3(p.west, p.south + p.span, p.span),
      };
      shader.fragmentShader =
        "uniform sampler2D nzImage; uniform vec3 nzAtlas,nzPatch;\n" +
        shader.fragmentShader.replace(
          "#include <map_fragment>",
          `#include <map_fragment>
    if(nzAtlas.z>0. && diffuseColor.a>0.){
      vec2 ll=nzPatch.xy+vMapUv*vec2(1.,-1.)*nzPatch.z;
      float north=log(tan(.7853981634+ll.y*.00872664626));
      vec2 st=((vec2(ll.x/360.,-north/6.28318530718)+.5)*nzAtlas.z-nzAtlas.xy)/${side}.;
      vec2 edge=min(st,1.-st);
      vec4 photo=texture2D(nzImage,st);
      float weight=smoothstep(0.,.13,min(edge.x,edge.y))*photo.a*diffuseColor.a;
      diffuseColor.rgb=mix(diffuseColor.rgb,photo.rgb,.90*weight);
    }`,
        );
    };
  }
  update(point, km, style) {
    const next = mosaic(point, km, style);
    if ((next?.key ?? null) === this.key) return;
    this.key = next?.key ?? null;
    this.controller?.abort();
    if (!next) {
      this.bounds.value.z = 0;
      this.texture.value?.dispose();
      this.texture.value = null;
      this.credit.hidden = true;
      return;
    }
    this.controller = new AbortController();
    this.load(next, this.controller.signal).catch(() => {});
  }
  async load({ z, x, y, n }, signal) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side * 256;
    const ctx = canvas.getContext("2d");
    let i = 0,
      loaded = 0;
    const jobs = [];
    for (let row = 0; row < side; row++)
      for (let col = 0; col < side; col++) {
        if (x + col < n) jobs.push({ row, col });
      }
    const dist = ({ row, col }) => Math.hypot(row - 2.5, col - 2.5);
    jobs.sort((a, b) => dist(a) - dist(b));
    const lane = async () => {
      while (i < jobs.length && !signal.aborted) {
        const { row, col } = jobs[i++];
        try {
          const response = await fetch(
            root + z + "/" + (x + col) + "/" + (y + row) + ".webp",
            { signal: AbortSignal.any([signal, AbortSignal.timeout(9000)]) },
          );
          if ([401, 403, 429].includes(response.status)) return;
          if (!response.ok) continue;
          const image = await createImageBitmap(await response.blob());
          ctx.drawImage(image, col * 256, row * 256, 256, 256);
          image.close();
          loaded++;
        } catch {
          /* Transparent gaps leave native land cover in place. */
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, lane));
    if (signal.aborted || !loaded) return;
    const atlas = new THREE.CanvasTexture(canvas);
    atlas.flipY = false;
    atlas.colorSpace = THREE.SRGBColorSpace;
    this.texture.value?.dispose();
    this.texture.value = atlas;
    this.bounds.value.set(x, y, n);
    this.credit.hidden = false;
  }
}
