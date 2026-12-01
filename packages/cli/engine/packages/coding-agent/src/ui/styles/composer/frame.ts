/**
 * The composer in the terminal (`col` nodes with role `omp.editor` and
 * `omp.editor.<state>`): its text field inside the chrome of the composer's
 * shape, the completion popup under it.
 *
 * The field (`line` row → `editor`) is painted at the wrap width the shape
 * leaves, plus the padding cell an end-of-row caret may take; each of its
 * rows goes through the shape's row renderer with its padding and gutter.
 * The status bar facts, mode chip and send/stop controls are native-only: the
 * terminal shows them in the status line. `term.faint` dims every cell (the
 * keys are away at an ask above).
 */
import type { UiNode } from "@oh-my-pi/pi-tui";
import { type Block, type Cell, defineRolePainter, EMPTY_BLOCK, type PaintContext } from "@oh-my-pi/pi-tui/term/paint";
import { sgrPair } from "@oh-my-pi/pi-tui/text/ansi";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { fgSgr } from "@oh-my-pi/pi-tui/theme/color";
import { type ComposerChromeContext, type ComposerStatus, caretOverflow, composerShape } from "./shapes";

/** Terminal-only facts of the composer node (its `term` prop). */
export type ComposerTerm = {
	/** Registered shape id (`box` when unknown). */
	readonly shape?: string;
	/** Padding inside the side chrome (the shape's default otherwise). */
	readonly paddingX?: number;
	/** Status content for shapes that show one in their top chrome. */
	readonly status?: ComposerStatus;
	/** The border's color: a theme color key or a `#rrggbb` hex (a session accent). */
	readonly border?: string;
	/** Dim the border (the view is proxied at a focused subagent). */
	readonly borderFaint?: boolean;
	/** Dim every cell. */
	readonly faint?: boolean;
	/** Move the box bottom border to its own row while the hardware cursor is active (macOS IME preedit). */
	readonly imeSafeCursor?: boolean;
};

/** Background and text color over `text`, reopened after the resets inside it. */
function surface(cx: PaintContext, text: string): string {
	const [bg] = sgrPair(inner => cx.theme.bg("userMessageBg", inner));
	const [fg] = sgrPair(inner => cx.theme.fgResolved("text", inner));
	const body = text.replace(/\x1b\[(0|39|49)?m/g, reset =>
		reset === "\x1b[39m" ? `${reset}${fg}` : reset === "\x1b[49m" ? `${reset}${bg}` : `${reset}${bg}${fg}`,
	);
	return `${bg}${fg}${body}\x1b[39m\x1b[49m`;
}

/** Dim a row, reopening faint after every reset that ends it. */
function faint(row: string): string {
	return `\x1b[2m${row.replace(/\x1b\[(?:0|22)?m/g, reset => `${reset}\x1b[2m`)}\x1b[22m`;
}

/** The composer's field node (`line` row → `editor`). */
export function composerField(node: UiNode): UiNode | undefined {
	const line = node.children().find(child => child.key() === "line");
	return line?.children().find(child => child.kind === "editor" || child.kind === "input");
}

/** Calm dashboard Aurora stops (deep sapphire -> calm teal mist -> aurora teal -> horizon blue -> soft starlight -> ice starlight core). */
const COSMIC_BORDER_STOPS: ReadonlyArray<readonly [number, number, number]> = [
	[44, 78, 128],
	[56, 130, 148],
	[45, 212, 191],
	[59, 130, 246],
	[147, 197, 253],
	[186, 230, 253],
];

const PIXEL_FLAME_GLYPHS = [" ", "░", "▒", "▓", "█"] as const;

function lerpHexColor(t: number): string {
	const wrapped = ((t % 1) + 1) % 1;
	const scaled = wrapped * COSMIC_BORDER_STOPS.length;
	const idx = Math.floor(scaled) % COSMIC_BORDER_STOPS.length;
	const nextIdx = (idx + 1) % COSMIC_BORDER_STOPS.length;
	const frac = scaled - Math.floor(scaled);
	const a = COSMIC_BORDER_STOPS[idx]!;
	const b = COSMIC_BORDER_STOPS[nextIdx]!;
	const toHex = (n: number) => Math.round(n).toString(16).padStart(2, "0");
	return `#${toHex(a[0] + (b[0] - a[0]) * frac)}${toHex(a[1] + (b[1] - a[1]) * frac)}${toHex(a[2] + (b[2] - a[2]) * frac)}`;
}

function paintCosmicBorder(text: string, depth: PaintContext["theme"]["depth"], nowMs: number, phaseOffset: number): string {
	const chars = Array.from(text);
	if (chars.length === 0) return "";
	const tick = Math.floor(nowMs / 65);
	const basePhase = (nowMs % 2800) / 2800 + phaseOffset;
	const span = Math.max(24, chars.length);
	let out = "";
	for (let i = 0; i < chars.length; i++) {
		const ch = chars[i]!;
		if (ch === " ") {
			out += " ";
			continue;
		}
		const distFromRight = chars.length - 1 - i;
		const rightBlaze = distFromRight < 14
			? 0.42 + ((Math.sin(i * 1.9 - tick * 0.75) + 1) * 0.22)
			: 0;
		const t = distFromRight < 14 ? rightBlaze : basePhase + i / span;
		out += fgSgr(lerpHexColor(t), depth) + ch;
	}
	return `${out}\x1b[39m`;
}

/** Pixel-textured calm aurora fire along the right edge of the TUI composer (`width` guarantees 1-cell glyphs). */
function paintRightPixelCosmicFlame(
	width: number,
	nowMs: number,
	rowIdx: number,
	depth: PaintContext["theme"]["depth"],
): string {
	if (width <= 0) return "";
	const step = Math.floor(nowMs / 85);
	let out = "";
	for (let x = 0; x < width; x++) {
		const heatBase = (x + 1) / width; // 0 -> 1 toward right wall
		const wave =
			Math.sin(x * 1.45 - step * 0.8 + rowIdx * 1.7) * 0.26 +
			Math.cos(x * 2.7 + step * 1.1 - rowIdx * 2.3) * 0.20;
		const energy = Math.max(0, Math.min(1, heatBase * 0.88 + wave));
		if (energy < 0.22) {
			out += " ";
			continue;
		}
		const glyphIdx = Math.min(
			PIXEL_FLAME_GLYPHS.length - 1,
			Math.max(1, Math.floor(energy * PIXEL_FLAME_GLYPHS.length)),
		);
		const colorPhase = 0.16 + energy * 0.68 + (step % 7) * 0.02;
		out += fgSgr(lerpHexColor(colorPhase), depth) + PIXEL_FLAME_GLYPHS[glyphIdx]!;
	}
	return `${out}\x1b[39m`;
}

function paintComposer(node: UiNode, cx: PaintContext): Block {
	const term = ((node.props() as { term?: ComposerTerm }).term ?? {}) as ComposerTerm;
	const theme = cx.theme;
	const shape = composerShape(term.shape);
	const paddingX = term.paddingX ?? shape.paddingX;
	const side = shape.sideWidth(paddingX);
	const gutterWidth = shape.gutter ? Math.min(visibleWidth(shape.gutter), Math.max(0, cx.width - 2 * side)) : 0;
	const contentWidth = Math.max(0, cx.width - 2 * side - gutterWidth);
	// A side-bordered shape without padding keeps a column for the end-of-row caret.
	const reserve = shape.sideBorders && paddingX === 0 ? 1 : 0;
	const wrapWidth = Math.max(1, contentWidth - reserve);
	const field = composerField(node);
	const block = field ? cx.paint(field, wrapWidth + caretOverflow(shape, paddingX)) : EMPTY_BLOCK;

	// A status source draws for the shape's attachment at the cells inside its side chrome.
	const status =
		typeof term.status === "function"
			? shape.statusAttachment && term.status(cx, shape.statusAttachment, Math.max(0, cx.width - 2 * side))
			: term.status;
	const isCosmicMax = term.border === "thinkingMax";
	const cosmicNow = isCosmicMax ? cx.now(true) : 0;
	let borderCallIndex = 0;
	const chrome: ComposerChromeContext = {
		width: cx.width,
		paddingX,
		theme,
		border: text => {
			const color = term.border ?? "borderMuted";
			const drawn = isCosmicMax
				? paintCosmicBorder(text, theme.depth, cosmicNow, (borderCallIndex++ % 8) * 0.12)
				: color.startsWith("#")
					? `${fgSgr(color, theme.depth)}${text}\x1b[39m`
					: theme.fg(color, text);
			return term.borderFaint ? `\x1b[2m${drawn}\x1b[22m` : drawn;
		},
		accent: text => theme.fg("accent", text),
		surface: text => surface(cx, text),
		box: theme.symbols.box,
		...(status ? { status } : {}),
	};
	const gutter = shape.gutter ? shape.gutter.slice(0, gutterWidth) : "";
	const rows: string[] = [];
	const top = shape.top?.(chrome);
	if (top !== undefined) rows.push(top);
	let cursor: Cell | undefined;
	const fieldRows = block.rows.length > 0 ? block.rows : [""];
	const imeSafeCursorTail = term.imeSafeCursor === true && shape.sideBorders;
	for (let i = 0; i < fieldRows.length; i++) {
		const text = fieldRows[i]!;
		const width = visibleWidth(text);
		const spare = Math.max(0, contentWidth - width);
		const rowImeSafe = i === fieldRows.length - 1 && imeSafeCursorTail;
		let pad = " ".repeat(spare);
		if (isCosmicMax && !rowImeSafe && spare >= 4) {
			const flameWidth = Math.min(12, spare - 1);
			pad = " ".repeat(spare - flameWidth) + paintRightPixelCosmicFlame(flameWidth, cosmicNow, i, theme.depth);
		}
		const rendered = shape.row({
			...chrome,
			text,
			pad,
			gutter: i === 0 ? gutter : " ".repeat(gutterWidth),
			first: i === 0,
			last: i === fieldRows.length - 1,
			imeSafeCursorTail: rowImeSafe,
			overflow: Math.max(0, width - contentWidth),
		});
		const textFirst = Array.isArray(rendered);
		if (block.cursor?.row === i) {
			cursor = {
				row: rows.length + (textFirst ? 0 : rendered.textRow),
				col: side + gutterWidth + block.cursor.col,
			};
		}
		rows.push(...(textFirst ? rendered : rendered.rows));
	}
	const bottom = shape.bottom?.(chrome);
	if (bottom !== undefined) rows.push(bottom);

	// The popup covers the transcript above the composer rather than taking room from it.
	const popup = node.children().find(child => {
		if (child.kind === "overlay") return true;
		if (child.kind !== "picker") return false;
		const childProps = child.props();
		return "modal" in childProps && childProps.modal === false;
	});
	const covering = popup ? cx.paint(popup, cx.width).rows : [];
	rows.push(...covering);
	return {
		rows: term.faint ? rows.map(faint) : rows,
		...(covering.length > 0 ? { covering: covering.length } : {}),
		...(cursor ? { cursor } : {}),
	};
}

defineRolePainter("col", "omp.editor", paintComposer);
defineRolePainter("col", "omp.editor", paintComposer, { prefix: true });
