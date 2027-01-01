import jsPDF, { jsPDFOptions } from 'jspdf';
import { UserOptions } from 'jspdf-autotable';
import { RenderSecurityOptions, SecurityViolation } from './security';
import { RenderWarning, WarningListener } from '../store/renderWarnings';
import { ComponentOverrides } from './components';

/**
 * One coloured run of a highlighted code line: a piece of text and the colour
 * it should be drawn in. A missing `color` renders in
 * `codeBlock.textColor` (default `'#000000'`).
 */
export type CodeBlockHighlightRun = {
    text: string;
    color?: string;
};

/**
 * Hook that colours the tokens of a code block without replacing the
 * built-in renderer's layout: background box, padding, language label and
 * page breaking are all still handled by the renderer (issue #86).
 *
 * Receives the block's code (tabs already expanded, trailing whitespace
 * trimmed) and its info-string language, and returns one array of runs per
 * source line. The hook must be synchronous, like the renderers themselves.
 * The library stays dependency-free: convert a real highlighter's output
 * (highlight.js, Shiki, ...) into runs in your own code — the
 * [code-block highlighting guide](/guide/code-block-highlighting) shows how.
 *
 * A hook result that throws, returns the wrong number of lines, or whose
 * runs do not tile a source line is ignored for the affected lines (with a
 * `CODE_HIGHLIGHT_FAILED` warning) and the block renders in the default
 * text colour. Long source lines still wrap; each wrapped fragment keeps the
 * colour of the run it came from.
 */
export type CodeBlockHighlightFn = (
    code: string,
    lang?: string,
) => Array<Array<CodeBlockHighlightRun>>;

/**
 * Supplies image data for a markdown image `src`, replacing the built-in
 * `fetch` for that image. Return `undefined` to fall back to the built-in
 * fetch.
 *
 * - A returned `string` is used as the image's `data:` URL as-is.
 * - `Uint8Array` bytes or a `Blob` are converted to a `data:` URL the same
 *   way fetched images are.
 */
export type ImageLoader = (
    src: string,
) => Promise<string | Uint8Array | Blob | undefined>;

export type RenderOption = {
    /**
     * Where rendering starts. Defaults to the top-left of the content area —
     * `{ x: page.xpading, y: page.topmargin }`, or the margin origin when
     * `page.margin` is used.
     *
     * Note that only the first line honours `cursor.x`; subsequent blocks start
     * at the left edge of the content column.
     */
    cursor?: {
        x: number;
        y: number;
    };
    page?: {
        format?: string | number[];
        unit?: jsPDFOptions['unit'];
        orientation?: jsPDFOptions['orientation'];
        /**
         * Page margins in document units. When present, the content area is
         * derived from the document's own page size, and the individual
         * geometry fields below are computed rather than supplied.
         *
         * Prefer this over setting `maxContentWidth`/`maxContentHeight` by hand:
         * those must be kept consistent with the page format manually, and an
         * inconsistent pair is the most common source of layout surprises.
         */
        margin?: PageMargin;
        /**
         * Width of the content column in document units.
         * @deprecated Prefer `page.margin`, which derives this from the document.
         */
        maxContentWidth?: number;
        /**
         * Absolute Y coordinate of the bottom of the content area — not a
         * height, despite the name.
         * @deprecated Prefer `page.margin`, which derives this from the document.
         */
        maxContentHeight?: number;
        lineSpace?: number;
        defaultLineHeightFactor?: number;
        defaultFontSize?: number;
        defaultTitleFontSize?: number;
        /**
         * Y coordinate at which content starts on each page.
         * @deprecated Prefer `page.margin.top`.
         */
        topmargin?: number;
        /**
         * X coordinate of the left edge of the content column.
         * @deprecated Prefer `page.margin.left`.
         */
        xpading?: number;
        /**
         * Horizontal margin used when positioning headers and footers.
         * @deprecated Prefer `page.margin`.
         */
        xmargin?: number;
        indent?: number;
    };
    font?: {
        /** Defaults to helvetica bold. */
        bold?: FontItem;
        regular: FontItem;
        /**
         * @deprecated Never read by the renderer. Supplying it has no effect
         * and it will be removed in a future major version.
         */
        light?: FontItem;
        italic?: FontItem;
        boldItalic?: FontItem;
        code?: FontItem;
    };
    heading?: {
        /** Whether headings should use bold font. Default: true */
        bold?: boolean;
        /** Font size for h1-h6. Values are absolute (e.g. 22, 20, 18, 16, 14, 12). */
        h1?: number;
        h2?: number;
        h3?: number;
        h4?: number;
        h5?: number;
        h6?: number;
        /** Space below heading before next element, in doc units. Default: 2 */
        bottomSpacing?: number;
        /** Text color for all headings as hex. Default: '#000000' */
        color?: string;
        h1Color?: string;
        h2Color?: string;
        h3Color?: string;
        h4Color?: string;
        h5Color?: string;
        h6Color?: string;
    };
    list?: {
        /** Bullet character for unordered lists. Default: '\u2022 ' */
        bulletChar?: string;
        /** Extra indent per nesting level in doc units. Default: uses page.indent */
        indentSize?: number;
        /** Vertical space between list items. Used when spacing.betweenListItems is not provided. */
        itemSpacing?: number;
    };
    paragraph?: {
        /** Space below each paragraph in doc units. Default: lineSpace */
        bottomSpacing?: number;
        /** Text color for paragraph text as hex. Default: '#000000' */
        color?: string;
    };
    blockquote?: {
        /** Left bar color as hex. Default: '#AAAAAA' */
        barColor?: string;
        /** Left bar width in doc units. Default: 1 */
        barWidth?: number;
        /** Left padding from bar to text in doc units. Default: 4 */
        paddingLeft?: number;
        /** Background color as hex. Default: undefined (transparent) */
        backgroundColor?: string;
        /** Space below blockquote before next element, in doc units. Default: lineSpace */
        bottomSpacing?: number;
    };
    content?: {
        textAlignment: 'left' | 'right' | 'center' | 'justify';
    };
    codespan?: {
        /** Background color for inline code. Default: '#EEEEEE' */
        backgroundColor?: string;
        /** Padding around inline code text. Default: 0.5 */
        padding?: number;
        /** Whether to show background rectangle. Default: true */
        showBackground?: boolean;
        /** Font size scale factor for code. Default: 0.9 */
        fontSizeScale?: number;
    };
    link?: {
        /** Link text color as [r, g, b]. Default: [0, 0, 255] */
        linkColor?: [number, number, number];
        /** Whether to underline links. Default: false */
        underline?: boolean;
    };
    table?: UserOptions;
    image?: {
        /** Default alignment for images: 'left' | 'center' | 'right'. Default: 'left' */
        defaultAlign?: 'left' | 'center' | 'right';
        /**
         * Supplies image data for a `src` instead of the built-in `fetch`.
         *
         * Called with the raw `src` before the built-in fetch runs, so it can
         * read local files in Node, send auth headers, resolve relative paths
         * against a base URL, or serve from a cache. Return `undefined` to
         * fall back to the built-in fetch for that image.
         *
         * - A returned `string` is used as the image's `data:` URL as-is.
         * - `Uint8Array` bytes or a `Blob` are converted to a `data:` URL the
         *   same way fetched images are.
         *
         * Security interplay: with `security.enabled`, the URL checks run
         * *before* the loader is called, so a blocked URL never reaches it,
         * `security.maxImageSizeBytes` applies to whatever the loader
         * returns, and the returned content itself is validated: an SVG
         * returned while `security.allowSvgImages` is false is rejected with
         * `SVG_BLOCKED`, a `data:` URL returned while
         * `security.allowDataUrls` is false is rejected with
         * `DATA_URL_BLOCKED`, and a non-image content type is rejected with
         * `IMAGE_TYPE_BLOCKED`. The loader itself is not responsible for
         * validating URLs or enforcing size limits — the renderer does that
         * around it. If the loader performs its own HTTP fetch instead of
         * returning `undefined`, it is responsible for its own redirect and
         * timeout enforcement inside the callback: the built-in fetch's
         * redirect re-validation and `security.imageFetchTimeoutMs` do not
         * apply to the loader's own requests.
         */
        load?: ImageLoader;
    };
    codeBlock?: {
        backgroundColor?: string;
        borderColor?: string;
        borderRadius?: number;
        padding?: number;
        fontSizeScale?: number;
        /** Whether to show language label. Default: true */
        showLanguageLabel?: boolean;
        /** Text color for code content as hex. Default: '#000000' */
        textColor?: string;
        /** Language label color as hex. Default: '#666666' */
        labelColor?: string;
        /** Tab stop width used to expand tabs in code blocks. Default: 4 */
        tabSize?: number;
        /**
         * Opt-in syntax highlighting for code blocks (issue #86).
         *
         * A synchronous hook the built-in renderer calls with the block's
         * code and language. It returns one array of coloured runs per source
         * line; the renderer keeps doing the layout (wrapping, pagination,
         * background box, language label) and draws each run in its colour.
         * Without it, output is unchanged.
         */
        highlight?: CodeBlockHighlightFn;
    };
    spacing?: {
        /** Space below headings in doc units. Default: 2 */
        afterHeading?: number;
        /** Space below paragraphs in doc units. Default: 3 */
        afterParagraph?: number;
        /** Space below code blocks in doc units. Default: 3 */
        afterCodeBlock?: number;
        /** Space below blockquotes in doc units. Default: 3 */
        afterBlockquote?: number;
        /** Space below images in doc units. Default: 2 */
        afterImage?: number;
        /** Space below horizontal rules in doc units. Default: 2 */
        afterHR?: number;
        /** Space between list items in doc units. Default: 0 */
        betweenListItems?: number;
        /** Space below a complete list in doc units. Default: 3 */
        afterList?: number;
        /** Space below tables in doc units. Default: 3 */
        afterTable?: number;
        /**
         * How blank lines between blocks affect vertical spacing.
         *
         * - `'preserve'` (default): each blank line in the source adds a line
         *   of space on top of the `spacing.*` values. This is the historical
         *   behaviour and keeps existing documents rendering identically.
         * - `'collapse'`: blank lines add nothing, so the `spacing.*` options
         *   alone determine the gap between blocks.
         *
         * `'collapse'` is the intended behaviour and becomes the default in the
         * next major version.
         */
        blankLines?: 'preserve' | 'collapse';
    };
    header?: {
        /** Text to render in header area of each page */
        text?: string | ((pageNumber: number, totalPages: number) => string);
        /** Y position of header text from top in doc units. Default: 5 */
        y?: number;
        /** Font size for header text. Default: 9 */
        fontSize?: number;
        /** Text color for header. Default: '#666666' */
        color?: string;
        /** Alignment of header text. Default: 'center' */
        align?: 'left' | 'center' | 'right';
    };
    footer?: {
        /** Text to render in footer area of each page */
        text?: string | ((pageNumber: number, totalPages: number) => string);
        /** Y position from top of page in doc units. Default: pageHeight - 5 */
        y?: number;
        /** Font size for footer text. Default: 9 */
        fontSize?: number;
        /** Text color for footer. Default: '#666666' */
        color?: string;
        /** Alignment of footer text. Default: 'right' */
        align?: 'right' | 'left' | 'center';
        /** Shortcut: render page numbers with format "Page X of Y" */
        showPageNumbers?: boolean;
    };
    /**
     * Which pages the header/footer page numbers refer to.
     *
     * - `'document'` (default): `pageNumber`/`totalPages` passed to the
     *   header/footer callbacks (and rendered by `footer.showPageNumbers`)
     *   are absolute within the whole document. This is the historical
     *   behaviour and keeps existing documents rendering identically when
     *   sections are appended to one globally numbered document.
     * - `'render-relative'`: pages are numbered 1..N and the total is the
     *   number of pages the current render produced, so a render appended
     *   after existing content numbers its own pages from 1 (issue #116).
     */
    pageNumbers?: 'document' | 'render-relative';
    /**
     * How a single newline inside a paragraph is treated.
     *
     * - `true` (default): renders a hard line break. This is the historical
     *   behaviour and keeps existing documents rendering identically.
     * - `false`: renders a space, which is what CommonMark specifies for a
     *   soft line break.
     *
     * `false` becomes the default in the next major version.
     */
    breaks?: boolean;
    /**
     * Opt-in PDF bookmarks (document outline) generated from headings.
     *
     * - `true`: one outline entry per heading, nested by heading depth.
     * - `{ maxDepth }`: only headings at or above that depth are included.
     *
     * Off by default, so existing documents render unchanged. Each entry's
     * title is the heading's plain text without markup, and it points at
     * the page the heading was drawn on.
     */
    outline?: boolean | { maxDepth?: number };
    /**
     * Called for each thing the render decided not to draw. Fires in addition
     * to the `warnings` array on the result.
     */
    onWarning?: WarningListener;
    /**
     * Replace or decorate the built-in block renderers.
     *
     * Each override receives the drawing context and a `next()` that runs the
     * built-in, so an override can decorate rather than replace. An override
     * that throws is reported and falls back to the built-in.
     */
    components?: ComponentOverrides;
    /**
     * Suppresses the library's own `console.warn` output. Warnings are still
     * collected on the result and still reach `onWarning`.
     */
    silent?: boolean;
    pageBreakHandler?: (doc: jsPDF) => void;
    /**
     * Called with the final Y position once rendering completes.
     *
     * @deprecated Prefer the `endY` field of the object `MdTextRender` returns.
     */
    endCursorYHandler?: (y: number) => void;
    security?: RenderSecurityOptions;
};

export type Cursor = { x: number; y: number };

/** Page margins in document units. */
export type PageMargin = {
    top?: number;
    right?: number;
    bottom?: number;
    left?: number;
};

type FontItem = {
    name: string;
    style: string;
};

/**
 * `RenderOption` after `validateOptions` has filled in every default.
 *
 * `RenderOption` is the permissive shape a caller supplies; this is the
 * complete shape the renderer works with. Keeping them separate means the
 * renderer's assumptions are checked by the compiler rather than upheld by
 * convention, and callers are not forced to supply values the library already
 * has sensible defaults for.
 */
export type ResolvedRenderOption = Omit<
    RenderOption,
    'cursor' | 'page' | 'font' | 'endCursorYHandler' | 'pageNumbers'
> & {
    pageNumbers: 'document' | 'render-relative';
    cursor: Cursor;
    page: {
        format?: string | number[];
        unit: jsPDFOptions['unit'];
        orientation?: jsPDFOptions['orientation'];
        margin?: PageMargin;
        maxContentWidth: number;
        maxContentHeight: number;
        lineSpace: number;
        defaultLineHeightFactor: number;
        defaultFontSize: number;
        defaultTitleFontSize: number;
        topmargin: number;
        xpading: number;
        xmargin: number;
        indent: number;
    };
    font: {
        bold: FontItem;
        regular: FontItem;
        light?: FontItem;
        italic: FontItem;
        boldItalic: FontItem;
        code: FontItem;
    };
    breaks: boolean;
    endCursorYHandler: (y: number) => void;
};

/**
 * What a render produced, and what it could not.
 *
 * Returned by `MdTextRender`. `warnings` and `droppedNodes` exist because
 * failures in this library were previously silent — a caller had no way to
 * learn that the document they just generated was missing content.
 */
export interface RenderResult {
    /** Y position of the cursor when rendering finished. */
    endY: number;
    /** Page the render started on — relevant when rendering into an existing document. */
    startPage: number;
    /** Number of pages this render produced, including the one it started on. */
    pageCount: number;
    /** Everything the render could not draw. Empty on a clean render. */
    warnings: RenderWarning[];
    /** Total nodes discarded, summed across the warnings. */
    droppedNodes: number;
    /** Security violations raised during the render. */
    violations: SecurityViolation[];
}
