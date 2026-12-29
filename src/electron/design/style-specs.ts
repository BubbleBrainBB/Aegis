/**
 * What makes each built-in style itself beyond its colors and fonts: how it
 * lays a screen out, its type scale, spacing, how its controls look in each
 * state, what stays the same from page to page, and how it differs on the
 * web and on a phone. design_guide hands this to the agent; the style picker
 * shows the web and mobile lines beside each style's example.
 */
export interface StylePlatformSpec {
  /** How people move around. */
  navigation: string;
  /** How a screen is arranged. */
  layout: string;
  /** How much a screen holds: text and row sizes. */
  density: string;
  /** Where the main action sits and how it looks. */
  actions: string;
}

export interface StyleSpec {
  /** The one idea every screen in the style follows. */
  signature: string;
  layout: string[];
  /** Type roles with web and phone sizes. */
  type: string[];
  spacing: string[];
  /** Controls and their states. */
  components: string[];
  /** What stays fixed on every page of a design. */
  consistency: string[];
  avoid: string[];
  web: StylePlatformSpec;
  mobile: StylePlatformSpec;
}

export const STYLE_SPECS: Record<string, StyleSpec> = {
  "warm-paper": {
    signature: "A printed page: one reading column with a margin column beside it, hairlines instead of boxes, and a single ink pill for the action.",
    layout: [
      "Web: a 1120px page with a reading column of about 680px and a margin column of about 240px for notes, dates and captions. Nothing else flanks the text.",
      "Lists are rows split by hairlines: a serif title, a sans line of meta, a value at the right. No card grids.",
      "Headlines sit flush left on the reading column. Center nothing but a short empty state.",
    ],
    type: [
      "Display: var(--font-display) 400, 56–64px/1.05 on the web, 34px/1.1 on a phone; one per screen.",
      "Title: var(--font-display) 500, 26–28px/1.2 on the web, 22px on a phone. Italic of the same face for quotes and emphasis.",
      "Body: var(--font-body) 17px/1.6 for reading, 15px/1.5 in lists and forms; 16px minimum on a phone.",
      "Meta: var(--font-body) 13px/1.4 in the muted color. Labels: 12px, weight 600, letter-spacing .06em, uppercase, only above a group.",
    ],
    spacing: [
      "Sections 72–96px apart on the web and 40px on a phone; rows 20px above and below their text.",
      "Page margins 64px on the web, 24px on a phone. Related lines sit 8px apart, groups 24px.",
    ],
    components: [
      "Primary button: a pill 44px tall filled with the text color, label in the background color. Hover lightens the fill to 88%; pressed 80%; disabled 40% opacity. One per screen.",
      "Secondary button: the same pill with a 1px text-color outline and no fill. Links: accent text, 1px underline offset 3px.",
      "Fields have no box: a label in the meta size, the value at 17px, a hairline under it. Focus thickens the line to 2px in the text color; an error turns it to the danger color with one line of help under it.",
      "Current nav item: text color with a 1px underline; the others muted. Tabs are words, never pills.",
      "Progress is a 2px line. Tags are plain meta text, without a fill.",
      "Card only for an object that floats (a dialog, a popover). Page sections are never cards.",
      "Keyboard focus: a 2px accent ring offset 2px on every control.",
    ],
    consistency: [
      "The same nav baseline, page margins and column widths on every page.",
      "One accent mark per screen at most; the primary button is always the ink pill.",
      "Dates, counts and page numbers go in the margin column or at the row's right edge, in the meta size.",
    ],
    avoid: [
      "Card grids, shadows, tinted panels and gradients.",
      "Icons in colored circles; more than three icons on a screen.",
      "A centered hero with two buttons; bold sans headlines.",
    ],
    web: {
      navigation: "Text links on one line beside the wordmark; no sidebar.",
      layout: "A 680px reading column with a margin column for notes.",
      density: "Airy: 17px body, 72–96px between sections.",
      actions: "One ink pill, inline where the text ends.",
    },
    mobile: {
      navigation: "A tab bar of three or four words, the current one underlined.",
      layout: "One column with 24px margins; rows split by hairlines.",
      density: "17px body, rows about 72px, one idea per screen.",
      actions: "A full-width ink pill pinned above the tab bar.",
    },
  },
  "quiet-slate": {
    signature: "A working tool: sidebar, toolbar and table, everything on an 8px grid, with indigo only on the primary action and the selection.",
    layout: [
      "Web: a 232px sidebar, a 48px toolbar, then the content. Lists are tables; a selected row opens a detail panel of about 360px at the right.",
      "Filters sit in one row above the table. Columns keep fixed widths, numbers right-aligned.",
      "A page is one surface. Group with hairlines and 12px labels, not with a card around each group.",
    ],
    type: [
      "Page title: var(--font-display) 600, 15px in the toolbar on the web (20px/1.3 on a page without one), 28px large title on a phone.",
      "Section: 600, 15px. Body: 400, 13px/1.45 on the web, 15px on a phone.",
      "Label and table header: 500, 12px in the muted color, sentence case, never uppercase.",
      "Numbers: tabular figures. Ids and keys: var(--font-mono) 12px.",
    ],
    spacing: [
      "An 8px grid. Rows 36px on the web and 56px on a phone; controls 32px on the web and 44px on a phone.",
      "16px between groups of controls, 24px page padding, 12px between a label and its field group.",
    ],
    components: [
      "Buttons: 32px tall, 8px radius. Primary filled with the accent; secondary white with a 1px line; ghost for toolbar icons. Hover darkens 6%; disabled 45% opacity.",
      "Table rows: hover a 4% text tint; selected an 8% accent tint with the title at weight 600; a checkbox appears at the left on hover.",
      "Status: a 6px dot and a label, no pill fill. Priority and counts as plain text.",
      "Fields: 32px, 1px line, 8px radius. Focus: accent border and a 3px ring at 20% accent. Error: danger border and one line under it.",
      "Sidebar item: 32px; current item on a 10% text tint with weight 600; counts right-aligned in the muted color.",
      "Selecting rows shows a bulk bar in place of the filter row.",
    ],
    consistency: [
      "The sidebar's width, order and icons never change between pages; the toolbar stays 48px.",
      "A status keeps one color and one word everywhere. The accent never decorates.",
      "The same column order and alignment for the same data on every page.",
    ],
    avoid: [
      "A row of stat cards at the top of every page; cards inside cards.",
      "Shadows heavier than a hairline, gradients, hero headlines.",
      "Icons that carry no meaning; colored tag fills for every value.",
    ],
    web: {
      navigation: "A 232px sidebar with groups and counts; a search field in the toolbar.",
      layout: "Toolbar, a filter row, then a table with a detail panel.",
      density: "Compact: 13px text, 36px rows, 32px controls.",
      actions: "One indigo button at the top right; a bulk bar on select.",
    },
    mobile: {
      navigation: "A tab bar of four icons with labels; a large title that collapses.",
      layout: "A segmented filter, a grouped list, detail pushed in.",
      density: "15px text, 56px two-line rows, 44px controls.",
      actions: "An indigo button in the nav bar; swipe a row for the rest.",
    },
  },
  "forest-night": {
    signature: "A room at dusk: one focal object lit on dark, stepped surfaces without borders, and a single sage control.",
    layout: [
      "Web: a slim 200px rail of words, a focal panel taking about two thirds, and a quiet list beside it. A persistent bar runs along the bottom when something is playing or in progress.",
      "One thing leads each screen (the player, the route, the entry). Everything else is a list in the muted color.",
      "Separate with lightness: background, then surface, then raised. A border only where two equal surfaces meet.",
    ],
    type: [
      "Display: var(--font-display) 400, 44–56px/1.05 on the web, 32px on a phone.",
      "Title: var(--font-display) 500, 22px. Body: var(--font-body) 15px/1.55 on the web, 16px on a phone.",
      "Label: var(--font-body) 500, 12px, letter-spacing .08em, uppercase, muted; one per group at most.",
      "Times and counts: var(--font-body) with tabular figures.",
    ],
    spacing: [
      "Wide margins: 48px around the focal panel on the web, 24px on a phone. Rows 56px on the web, 60px on a phone.",
      "32px between groups; 12px between a title and its meta.",
    ],
    components: [
      "The main control is a sage circle (56px on the web, 64px on a phone) with the dark background color as its icon. Hover lightens it 8%; pressed scales to .97.",
      "Other controls are ghost icons at 80% text; hover brings them to full.",
      "Chips: a 1px line border, 36px tall. Selected: a 16% sage fill with sage text. Disabled: 40% opacity.",
      "Rows: hover on the raised surface; the current row keeps the raised surface with its title in sage.",
      "Sliders and progress: a 4px track in the line color, sage fill, a 14px thumb only on the active one.",
      "Fields: surface fill, no border, 10px radius. Focus: a 2px sage ring.",
    ],
    consistency: [
      "The rail and the bottom bar hold their place and height on every page.",
      "Sage is the brightest thing on a screen and is used once for an action and once for a state.",
      "Body text at 90% of the light ink, secondary in the muted color, on every surface.",
    ],
    avoid: [
      "Neon, glows, gradients on surfaces and pure black.",
      "A border around every panel; more than one bright element.",
      "Dense tables and small type; dashboards of tiles.",
    ],
    web: {
      navigation: "A slim rail of words at the left; a persistent bar along the bottom.",
      layout: "One focal panel at two thirds beside a quiet list.",
      density: "Comfortable: 15px text, 56px rows, wide margins.",
      actions: "One sage circle on the focal object; the rest are ghost icons.",
    },
    mobile: {
      navigation: "A tab bar of three icons; detail rises as a sheet.",
      layout: "The focal object fills the top half, a list scrolls under it.",
      density: "16px text, 60px rows, few items in view.",
      actions: "A 64px sage circle within thumb reach; chips for options.",
    },
  },
  "citrus-pop": {
    signature: "A market stall: a loud headline, chunky tiles in tinted fills, big prices, and an orange bar that always shows the total.",
    layout: [
      "Web: a top bar, a large headline with category chips under it, then a three-column grid of tiles beside a sticky summary column of about 340px.",
      "Tiles are filled blocks, not outlined cards: name and price large, one control each.",
      "Left-align the headline; let tiles vary in tint, never in size within a row.",
    ],
    type: [
      "Display: var(--font-display) 700, 64–72px/.98, letter-spacing -.02em on the web; 36px on a phone.",
      "Tile title: var(--font-display) 700, 20–22px. Body: var(--font-body) 16px/1.5.",
      "Price: var(--font-display) 700, 24–28px, tabular figures. Meta: 13px, weight 500.",
    ],
    spacing: [
      "20px gaps between tiles, 20px padding inside them; 48px between the headline block and the grid.",
      "Controls 48px tall on both web and phone; chips 40px.",
    ],
    components: [
      "Primary: an orange pill 52px tall with the count at the left and the total at the right. Pressed scales to .98; disabled 40% opacity. One per view.",
      "Tiles: an 18px radius and a fill mixed from the accent (8–16%) or the text color (6%). No border, no shadow. Hover deepens the tint and lifts 2px.",
      "Chips: white pills; the selected one filled with the text color, label in the background color.",
      "Stepper: two 36px circles around a tabular number; the plus is filled with the text color.",
      "Fields: white, 14px radius, 48px tall, no border. Focus: a 3px ring in the text color.",
      "Badges: text-color fill with a background-color label, 11px, weight 700.",
    ],
    consistency: [
      "The orange bar keeps its place and wording (count, action, total) on every screen of a flow.",
      "Orange is for the main action and one shape per section; tints carry the rest.",
      "The same tile radius, padding and price position everywhere.",
    ],
    avoid: [
      "Thin grey borders, drop shadows and gradients.",
      "Long paragraphs and small light type.",
      "Two orange buttons in one view; icons in place of prices.",
    ],
    web: {
      navigation: "A top bar with four links and a cart count; category chips under the headline.",
      layout: "A three-column tile grid beside a sticky summary.",
      density: "Chunky: 16px text, 48px controls, 20px gaps.",
      actions: "An orange pill with the total in it; steppers on tiles.",
    },
    mobile: {
      navigation: "A tab bar of four, the current icon filled; chips scroll sideways.",
      layout: "A large headline, then tiles two to a row.",
      density: "16px text, 48px controls, four tiles in view.",
      actions: "A full-width orange bar at the bottom with count and total.",
    },
  },
  "editorial-mono": {
    signature: "A printed index: a visible column grid, hairline rules, mono labels, a very large serif, and no color at all.",
    layout: [
      "Web: 12 columns with hairlines drawn between the main ones. A masthead line, then a wide headline, then an index of numbered rows.",
      "Content sits in the grid's columns: number, title, a short standfirst, a mono meta column. No panels.",
      "Rules do the dividing: 1px between rows, 2px under the masthead.",
    ],
    type: [
      "Display: var(--font-display) 400, 80–120px/.95 on the web, 44–56px on a phone. Italic for one word at most.",
      "Title: var(--font-display) 400, 28–32px/1.1. Body: var(--font-body) 15px/1.55 on the web, 16px on a phone.",
      "Label: var(--font-mono) 11–12px, uppercase, letter-spacing .08em. Numbers and dates in the same face.",
    ],
    spacing: [
      "Margins of 48px on the web and 20px on a phone; rows 56px on the web, 72px on a phone.",
      "Text sits tight to its rule (12–16px); sections stand 64px apart.",
    ],
    components: [
      "Buttons are square. Primary: black fill, white mono label in uppercase. Secondary: a 1px black outline. Hover inverts them; disabled is muted text on a dashed outline.",
      "Text actions: an underlined word with an arrow; hover thickens the underline.",
      "Selected and current: inverted (black fill, white text). Never a tint.",
      "Fields: a mono label and a rule under the value. Focus: the rule at 2px. Error: the word ERROR in mono before the message, in the danger color.",
      "Tags: mono text inside a 1px outline. Tables: mono header, hairline rows, numbers in mono.",
      "Keyboard focus: a 2px black outline offset 2px.",
    ],
    consistency: [
      "The grid's columns and margins are identical on every page; headlines start on the same column.",
      "Every label is mono uppercase; every title is the serif.",
      "No color: hierarchy comes from size, weight and space.",
    ],
    avoid: [
      "Any color, tint or shadow; rounded corners.",
      "Icons as decoration; filled cards.",
      "Centered layouts; more than two type sizes in a row.",
    ],
    web: {
      navigation: "A masthead line: wordmark, issue and date in mono, sections in a row.",
      layout: "12 columns with visible rules; an index of numbered rows.",
      density: "Wide margins, tight text: 12px mono labels, 56px rows.",
      actions: "A black square button, or an underlined word with an arrow.",
    },
    mobile: {
      navigation: "A bottom bar of mono words, the current one inverted; no icons.",
      layout: "One full-bleed column of numbered entries between rules.",
      density: "16px body, 11px mono labels, 72px rows.",
      actions: "A full-width black bar at the bottom, square.",
    },
  },
  "lavender-haze": {
    signature: "A soft desk: a few rounded white panels floating on lilac, one question or task per panel, choices as large chips.",
    layout: [
      "Web: a top bar with a centered view switch, then two or three panels with 24px gaps; the leading panel is twice as wide as the others.",
      "One job per panel. A panel never holds another panel.",
      "Content inside a panel is a short stack: a title, the thing itself, one action at the bottom right.",
    ],
    type: [
      "Display: var(--font-display) 600, 32–40px/1.15 on the web, 28px on a phone.",
      "Panel title: 600, 18px. Body: 15px/1.6 on the web, 16px on a phone.",
      "Label: 500, 12.5px in the muted color, sentence case.",
    ],
    spacing: [
      "24px between panels and 24px padding inside them (20px on a phone); 16px between items in a panel.",
      "Controls 44px on the web and 52px on a phone.",
    ],
    components: [
      "Panels: white, 16px radius, the faint violet shadow, no border.",
      "Primary button: violet fill, white label, 12px radius. Hover darkens 6%. Secondary: a 10% violet tint with violet text. Disabled: 45% opacity.",
      "Choice chips: 44px tall (52px on a phone), a 6% violet tint. Selected: violet fill, white label and a check. Hover: the tint at 12%.",
      "Fields: a 6% violet tint, no border, 12px radius. Focus: a 2px violet ring. Error: a danger ring and one line under it.",
      "The view switch is a segmented control on a tint; the current segment is white.",
      "Progress is a ring or a 6px rounded bar in violet on a tint.",
    ],
    consistency: [
      "The same panel radius, padding and shadow everywhere; at most three panels in view.",
      "Violet marks the primary action and what is selected, nothing else.",
      "Second person and gentle verbs on every screen.",
    ],
    avoid: [
      "Gradients; use flat tints of the accent.",
      "Dense tables, hard black blocks and sharp corners.",
      "Panels inside panels; heavy or dark shadows.",
    ],
    web: {
      navigation: "A top bar with a centered view switch; no sidebar.",
      layout: "Two or three floating panels, the leading one double width.",
      density: "Comfortable: 15px text, 44px controls, 24px padding.",
      actions: "A violet button at the bottom right of the leading panel.",
    },
    mobile: {
      navigation: "A floating rounded tab bar, inset from the edges.",
      layout: "Stacked panels, one question or task in each.",
      density: "16px text, 52px controls and choice chips.",
      actions: "A full-width violet button at the foot of the panel.",
    },
  },
  "swiss-grid": {
    signature: "A timetable poster: enormous figures against small text on a strict grid, thick rules, and red for the one thing that must be seen.",
    layout: [
      "Web: 12 columns. A heading block of 4 columns holds the huge figure; a table of 8 columns sits beside it. Everything is flush left.",
      "Thick rules (3px, text color) open sections; 1px rules split rows.",
      "Two or three type sizes, far apart. White space is part of the grid, so leave columns empty.",
    ],
    type: [
      "Display: var(--font-display) 800, 140–200px, letter-spacing -.04em on the web; 96–148px on a phone. Keep its line-height normal so the label above and the line below clear it.",
      "Title: 700, 28px/1.1. Body: 400, 14px/1.45 on the web, 15px on a phone.",
      "Labels and numbers in tables: var(--font-mono) 12px, uppercase for labels.",
      "Weights are 400 or 700 and above; never 500 or 600.",
    ],
    spacing: [
      "A 24px gutter and 48px margins on the web; 20px margins on a phone. Rows 48px on the web, 56px on a phone.",
      "64px above a thick rule, 16px below it.",
    ],
    components: [
      "Buttons: black fill, white label at weight 700, 4px radius, 44px tall. Hover: 85% black. Secondary: a 2px black outline.",
      "Current and selected: a 3px rule under the word, or a black fill with white text in a table.",
      "Status: a filled 8px square and a word. Red only for the single alert; everything else black.",
      "Fields: a 1px black outline, 4px radius. Focus: a 3px outline in the text color, offset 2px. Error: the outline and message in red.",
      "Tags: mono uppercase text without a fill. Tables: a 3px rule on top, mono header, 1px rows.",
    ],
    consistency: [
      "The same 12 columns and gutter on every page; headings start at column one.",
      "One red element per screen at most.",
      "Numbers wherever a number can replace an adjective, in the mono face inside tables.",
    ],
    avoid: [
      "Centered blocks, rounded cards, tints and shadows.",
      "Icons as decoration; illustration.",
      "Medium weights; more than one red element.",
    ],
    web: {
      navigation: "One top line: a bold wordmark, four links, a 3px rule beneath.",
      layout: "12 columns: a 4-column figure beside an 8-column table.",
      density: "Extreme contrast: 140–200px figures, 14px text, 48px rows.",
      actions: "A black rectangular button; red is kept for the one alert.",
    },
    mobile: {
      navigation: "A bottom bar of four bold words, the current one under a 3px rule.",
      layout: "One huge figure, then a flush-left list under thick rules.",
      density: "96–148px figure, 15px text, 56px rows.",
      actions: "A full-width black button; red only for a delay or an error.",
    },
  },
  "midnight-ink": {
    signature: "A console: an icon rail, three panes, data in mono, a status dot on every row and a key beside every action.",
    layout: [
      "Web: a 56px icon rail, a top bar with breadcrumbs and a command field, then three panes: a list, the detail with tabs, and a log or inspector.",
      "Panes are surfaces split by hairlines, not floating cards. Each has a 40px header.",
      "Data reads in columns: status, name, mono value, age.",
    ],
    type: [
      "Page title: var(--font-display) 600, 20px on the web, 24px on a phone.",
      "Body: 13px/1.5 on the web, 15px on a phone. Data, ids, times and logs: var(--font-mono) 12.5px (13px on a phone).",
      "Label: var(--font-mono) 11px, uppercase, letter-spacing .06em, muted.",
    ],
    spacing: [
      "Rows 32px on the web and 52px on a phone; pane padding 16px; 8px between a dot and its label.",
      "Controls 32px on the web, 44px on a phone.",
    ],
    components: [
      "Buttons: 32px, 8px radius. Primary filled with the blue accent; secondary on the raised surface with a hairline; each can end with a key chip. Hover lightens 6%; disabled 40% opacity.",
      "Key chip: var(--font-mono) 11px, a 1px line, 4px radius.",
      "Rows: hover on the raised surface; selected a 14% accent fill with full-strength text.",
      "Status: an 8px dot in the success, warning or danger token and a word; muted until something is wrong.",
      "Tabs: words with a 2px accent underline on the current one.",
      "Fields: surface fill, a 1px line, 8px radius. Focus: an accent border and a 3px ring at 25% accent.",
      "Logs and code: mono on the background color, one step darker than the pane.",
    ],
    consistency: [
      "The rail, the top bar and the pane headers keep their sizes on every page.",
      "The same status vocabulary and dot colors everywhere.",
      "Everything a person can copy (ids, hashes, durations) is in the mono face.",
    ],
    avoid: [
      "Glows, neon and gradients, including in backgrounds.",
      "Large hero numbers, illustration and rounded pills for everything.",
      "Light cards on the dark page; status color on healthy rows.",
    ],
    web: {
      navigation: "A 56px icon rail; breadcrumbs and a command field in the top bar.",
      layout: "Three panes: a list, the detail with tabs, a log.",
      density: "Compact: 13px text, 12.5px mono, 32px rows.",
      actions: "A blue button in the pane header; a key chip beside each action.",
    },
    mobile: {
      navigation: "A tab bar of four icons; status in the header.",
      layout: "A status summary, then a list of events; detail pushes in.",
      density: "15px text, 13px mono, 52px rows.",
      actions: "A sticky bottom bar: one blue button and one ghost.",
    },
  },
  terracotta: {
    signature: "A guesthouse welcome: an image or color block on one half, an unhurried form on the other, and choices as pills.",
    layout: [
      "Web: a centered serif wordmark with links either side, then a split: a tall image or color block on one half, the content and form on the other.",
      "A flow is a short stack of generous choices (dates, guests, a time), each a row of pills.",
      "The summary is the one card: rounded, with the warm shadow, holding the total and the action.",
    ],
    type: [
      "Display: var(--font-display) 400, 48–60px/1.05 on the web, 34px on a phone.",
      "Title: var(--font-display) 500, 24px. Body: var(--font-body) 16px/1.6.",
      "Label: var(--font-body) 500, 13px in the muted color. Prices: var(--font-display) 500, tabular figures.",
    ],
    spacing: [
      "96px between sections on the web, 40px on a phone; 32px between groups in a form.",
      "Controls 52px tall; 10px between pills.",
    ],
    components: [
      "Primary: a clay pill 52px tall with a white label. Hover darkens 6%; disabled 40% opacity.",
      "Choice pills: a 1px line border on the surface color. Selected: clay fill, white label. Unavailable: muted text with a line through it.",
      "Fields: surface fill, a 1px line, 14px radius, 52px tall, the label above. Focus: a clay border and a 3px ring at 18% clay.",
      "Stepper: two 40px circles with a 1px line around a number.",
      "Only the summary takes the card and its shadow. Everything else sits on the page.",
    ],
    consistency: [
      "The image or color block stays on the same side through a flow.",
      "The clay pill ends every step, with the total beside it.",
      "Warm tones only: sand, clay and brown ink.",
    ],
    avoid: [
      "Cold greys, dense tables and sharp corners.",
      "Grids of icons; gradients.",
      "Type under 13px; more than one card in view.",
    ],
    web: {
      navigation: "A centered serif wordmark with links either side; no sidebar.",
      layout: "A split: an image block on one half, the form on the other.",
      density: "Unhurried: 16px body, 52px controls, 96px between sections.",
      actions: "A clay pill at the end of the form, the total beside it.",
    },
    mobile: {
      navigation: "A back arrow and step title in a flow; a tab bar of four when browsing.",
      layout: "An image block on top, a rounded sheet rising over it.",
      density: "16px body, 52px controls, pills three or four to a row.",
      actions: "A clay pill pinned at the bottom with the price beside it.",
    },
  },
  "mint-fresh": {
    signature: "A clear statement: one large figure, a plain breakdown under it, every amount in tabular figures and the chart in tints of teal.",
    layout: [
      "Web: a top bar with section tabs, a summary band with one large figure and its context, then two columns: breakdown rows and a single chart.",
      "Rows read label left, amount right. A thin bar under a row shows its share.",
      "Group with at most two or three white cards on a screen; inside them, rows and hairlines.",
    ],
    type: [
      "Figure: var(--font-display) 600, 48–56px on the web, 40px on a phone, tabular figures.",
      "Section: 600, 20px. Body: 15px/1.5 on the web, 16px on a phone.",
      "Label: 500, 13px in the muted color. Amounts in rows: 600, 15px, tabular figures.",
    ],
    spacing: [
      "Rows 48px on the web and 60px on a phone; 24px card padding; 32px between the summary band and the columns.",
      "Controls 44px; 12px between a figure and its context line.",
    ],
    components: [
      "Primary: teal fill, white label, 10px radius, 44px tall. Hover darkens 6%. Secondary: a 1px line. Disabled: 45% opacity.",
      "Highlighted row or chip: a 10% teal tint. Selected period: teal text with a 2px underline.",
      "Share bars: 6px, rounded, teal on a 10% tint. Charts use tints of teal, three series at most.",
      "Positive values in teal; a value that needs attention in the warning token with a word beside it. Never color alone.",
      "Fields: white, a 1px line, 10px radius, 44px. Focus: a 3px ring at 20% teal. Error: a danger border and one line under it.",
    ],
    consistency: [
      "The figure, its unit and its context line keep one position and size on every page.",
      "The same sign, currency and decimal places for the same kind of amount everywhere.",
      "Teal means good or primary; the warning token means attention. Nothing else is colored.",
    ],
    avoid: [
      "Red and green on every row; more than three chart colors.",
      "Decorative icons, gradients and dark blocks.",
      "A grid of equal stat cards in place of one clear figure.",
    ],
    web: {
      navigation: "A top bar with section tabs and an account menu; no sidebar.",
      layout: "A summary band with one figure, then rows beside a chart.",
      density: "Balanced: 15px text, 48px rows, a 48–56px figure.",
      actions: "A teal button at the right of the summary band.",
    },
    mobile: {
      navigation: "A tab bar of four with labels; a period switch under the title.",
      layout: "The figure first, then a grouped list with amounts at the right.",
      density: "16px text, 60px rows, a 40px figure.",
      actions: "A full-width teal button under the figure.",
    },
  },
};
