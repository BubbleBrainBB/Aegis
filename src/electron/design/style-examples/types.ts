/**
 * A built-in style's own example screen: a real product page written against
 * the style's tokens, laid out the way the style lays screens out. The style
 * picker draws it; design_resources hands it to the agent as the style's
 * reference for structure, sizes and controls.
 */
export interface StyleExample {
  /** What it shows, for the picker: "Reading app · essay". */
  name: string;
  /** One line for the agent on what to take from it. */
  summary: string;
  width: number;
  height: number;
  html: string;
}

export interface StyleExamplePair {
  web: StyleExample;
  mobile: StyleExample;
}
