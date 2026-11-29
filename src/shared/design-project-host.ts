export type ProjectStudioMode = "select" | "interact" | "pan" | "comment";

export interface ProjectRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ProjectArtboardInfo {
  id: string;
  label: string;
  note?: string;
  selector: string;
  width: number;
  height: number;
}

export interface ProjectHostLayer {
  selector: string;
  tag: string;
  label: string;
  component?: string;
  text?: string;
  isArtboard?: boolean;
  children: ProjectHostLayer[];
}

export interface ProjectCssVar {
  name: string;
  value: string;
  computed: string;
  isColor: boolean;
}

export interface ProjectHostElement {
  selector: string;
  tag: string;
  label: string;
  text: string;
  textEditable: boolean;
  screenLabel?: string;
  components: string[];
  rect: ProjectRect;
  /** Unscaled CSS layout dimensions (offsetWidth × offsetHeight), matching DesignCanvas badge metrics. */
  layoutWidth: number;
  layoutHeight: number;
  /** Effective rendered CSS transform scale (rect.width / offsetWidth), e.g. 0.57 on a zoomed canvas. */
  scale: number;
  computedStyles: Record<string, string>;
  overrideStyles: Record<string, string>;
}

export interface ProjectHostSnapshot {
  title: string;
  path: string;
  hasCanvas: boolean;
  canvasZoom: number;
  artboards: ProjectArtboardInfo[];
  layers: ProjectHostLayer[];
  cssVars: ProjectCssVar[];
  editMode: {
    available: boolean;
    values: Record<string, unknown>;
  };
  overrides: Record<string, Record<string, string>>;
}
