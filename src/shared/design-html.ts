import { parse, serialize, type DefaultTreeAdapterMap } from "parse5";

import { normalizeDesignLayers } from "./design-layers";
import { DESIGN_LOGIC_TYPE, DESIGN_PROPS_TYPE } from "./design-component";

const tags = new Set(
  "html head body title style script div main section article header footer nav aside span p h1 h2 h3 h4 h5 h6 a button input label textarea select option ul ol li dl dt dd table thead tbody tfoot tr td th caption col colgroup img picture figure figcaption br hr strong b em i u s small sub sup code pre blockquote details summary progress meter canvas svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask use pattern symbol marker filter feGaussianBlur feOffset feMerge feMergeNode feColorMatrix feBlend feDropShadow animate animateTransform animateMotion set mpath aegis-use aegis-slot"
    .toLowerCase()
    .split(" "),
);
const smilTags = new Set(["animate", "animatetransform", "animatemotion", "set"]);
/** Scripts survive only as the board's inert logic and props data. */
const dataScripts = new Set([DESIGN_LOGIC_TYPE, DESIGN_PROPS_TYPE]);
/** Template directives the board runtime reads (never event-handler attributes). */
const directive = /^data-aegis-(?:if|else|for|key|on-[a-z]+|bind-[a-z][a-z0-9-]*|goto|deck|slide|notes|asset)$/;
const attrs = new Set(
  "class id style title role type value placeholder disabled checked selected for name width height viewbox d fill fill-opacity fill-rule stroke stroke-width stroke-linecap stroke-linejoin stroke-opacity stroke-dasharray stroke-dashoffset opacity x y x1 y1 x2 y2 cx cy r rx ry fx fy fr dx dy points transform offset stop-color stop-opacity preserveaspectratio clip-path clip-rule filter mask patternunits patterncontentunits gradientunits gradienttransform spreadmethod stddeviation in in2 result mode text-anchor dominant-baseline font-size font-weight font-family letter-spacing pathlength vector-effect marker-start marker-mid marker-end orient refx refy markerwidth markerheight markerunits attributename attributetype from to by values dur begin end min max restart repeatcount repeatdur calcmode keytimes keysplines keypoints additive accumulate path rotate colspan rowspan alt data-aegis-node-id data-aegis-layer-name data-aegis-hidden data-aegis-locked data-aegis-tweaks data-aegis-starter data-aegis-icon".split(
    " ",
  ),
);
export interface SanitizeDesignHtmlOptions {
  /** Whether to ensure every board element has a data-aegis-node-id. Default true. */
  normalizeLayers?: boolean;
  /** Layer ids an element that comes without one must not be given (they are another layer's). */
  reservedLayerIds?: Iterable<string>;
}
export function looksEscapedMarkup(html: string): boolean {
  const escaped = (html.match(/&lt;\/?[a-z][a-z0-9-]*(?:\s|&gt;|\/)/gi) ?? []).length;
  if (escaped < 3) return false;
  const real = (html.match(/<\/?[a-z][a-z0-9-]*(?:\s|>|\/)/gi) ?? []).length;
  return real === 0 || (/^\s*&lt;[a-z!]/i.test(html) && escaped > real);
}

export function sanitizeDesignHtml(html: string, options: SanitizeDesignHtmlOptions = {}): string {
  if (typeof html !== "string" || new TextEncoder().encode(html).length > 1_000_000)
    throw new Error("HTML must be text of at most 1 MB.");
  const doc = parse(html);
  function clean(parent: DefaultTreeAdapterMap["parentNode"]): void {
    parent.childNodes = parent.childNodes.filter((node) => {
      if (node.nodeName === "#text") return true;
      if (!("tagName" in node) || !tags.has(node.tagName.toLowerCase()))
        return false;
      const lowerTag = node.tagName.toLowerCase();
      if (node.tagName === "script") {
        const type = node.attrs.find((a) => a.name === "type")?.value.trim().toLowerCase();
        if (!type || !dataScripts.has(type)) return false;
        node.attrs = [{ name: "type", value: type }];
        node.childNodes = node.childNodes.filter((n) => n.nodeName === "#text");
        return true;
      }
      // The document's own <html> and <head> carry nothing: the frame puts its
      // security policy right after <html><head>, and an attribute there could
      // smuggle a fake "<head>" ahead of the real one.
      if (node.tagName === "html" || node.tagName === "head") {
        node.attrs = [];
        clean(node);
        return true;
      }
      // A component instance's attributes are its props.
      const instance = node.tagName === "aegis-use";
      node.attrs = node.attrs.filter((attr) => {
        const name = attr.name.toLowerCase();
        if (attr.namespace || attr.prefix) return false;
        if (/^on/.test(name)) return false;
        if (name === "attributename" && smilTags.has(lowerTag)) {
          if (/^(?:on|href$|xlink:href$|src$|action$|formaction$)/i.test(attr.value.trim())) return false;
          return true;
        }
        if (directive.test(name)) return true;
        if (instance && /^[a-z][a-z0-9-]{0,63}$/.test(name)) return true;
        if (name === "src")
          return (
            node.tagName === "img" &&
            // SVG in <img> never runs script.
            (/^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[a-z\d+/=\s]+$/i.test(attr.value) ||
              // A design system asset, resolved to its data URL when the board renders.
              /^aegis-asset:[\w.-]{1,80}$/.test(attr.value))
          );
        if (name === "href") return /^#[a-z\d_-]+$/i.test(attr.value);
        return attrs.has(name) || /^aria-[a-z-]+$/.test(name);
      });
      clean(node);
      return true;
    });
  }
  clean(doc);
  const serialized = serialize(doc);
  return options.normalizeLayers === false ? serialized : normalizeDesignLayers(serialized, options.reservedLayerIds);
}
