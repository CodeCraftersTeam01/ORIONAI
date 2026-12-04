/**
 * The Orion CLI brand mark for terminals: the Orion Desktop robot mascot rendered in
 * crisp half-block pixel art (glowing white antenna orb, metallic charcoal rounded head,
 * luminous white eyes, and stubby side arms), the half-block `orion` wordmark, and
 * interactive expressions (idle blinking & glances, typing eye-tracking, slash-command
 * excitement, thinking scan, and click/poke waving).
 */
import type { ColorDepth } from "@oh-my-pi/pi-tui/theme/color";

type Rgb = readonly [number, number, number];

/** Plain half-block silhouette of the Orion robot mascot (used by splash / monochrome fallbacks). */
export const LOGO: readonly string[] = [
	"     █     ",
	"  ▄█████▄  ",
	" ██ ▀ ▀ ██ ",
	"▄█████████▄",
	"  ▀█████▀  ",
];

/** Columns of {@link LOGO} and the rendered mascot. */
export const LOGO_WIDTH = 11;

/**
 * Interactive mascot state passed from the welcome card:
 * - `idle`: natural blinking, periodic curious glances, soft antenna breathing
 * - `typing`: eyes track down toward the prompt (left / center / right by input length)
 * - `command`: `/` slash command mode — bright cyan antenna + perked-up expression
 * - `thinking`: agent working — fast cyan antenna pulse + left-right scanning eyes
 * - `happy` / `wink`: triggered on click/poke — waving arms + sparkle/wink + shine sweep
 */
export type MascotMood = "idle" | "typing" | "command" | "thinking" | "happy" | "wink";
export type MascotGaze = "left" | "center" | "right" | "down-left" | "down-center" | "down-right";

export interface MascotState {
	readonly mood: MascotMood;
	readonly gaze?: MascotGaze;
	/** Terminal clock timestamp in ms for living animations (blinking, wave, glow). */
	readonly now?: number;
}

const MASCOT_RGB: Record<string, Rgb> = {
	A: [255, 255, 255], // Pure luminous white (eyes & bright antenna)
	C: [56, 189, 248], // Orion cosmic cyan (excited / thinking / active antenna)
	K: [186, 230, 253], // Soft ice-cyan (gentle breathing glow / blush)
	S: [130, 144, 166], // Metallic silver (antenna stem / closed eyelids)
	H: [148, 163, 184], // Specular top rim highlight (forehead sheen)
	B: [66, 74, 90], // Glossy charcoal-slate head/body
	F: [36, 42, 54], // Deep obsidian inner face
	D: [50, 56, 70], // Shaded lower contour & stubby side arms
};

const MASCOT_256: Record<string, number> = {
	A: 231,
	C: 81,
	K: 153,
	S: 247,
	H: 249,
	B: 239,
	F: 236,
	D: 238,
};

/** The `orion` wordmark in half-blocks, set beside the logo from its second row. */
export const WORDMARK: readonly string[] = [
	"▄▀▀▄ █▀▀▄ ▀█▀ ▄▀▀▄ █▀▀▄",
	"█  █ █▄▄▀  █  █  █ █  █",
	" ▀▀  ▀ ▀▄ ▀▀▀  ▀▀  ▀  ▀",
];

/** Columns of {@link WORDMARK}. */
export const WORDMARK_WIDTH = 23;

/** Gradient stops along the diagonal (truecolor): cosmic white → slate silver → Orion cyan. */
const STOPS: readonly Rgb[] = [
	[255, 255, 255],
	[148, 163, 184],
	[56, 189, 248],
];

/** The gradient on the 256-color palette. */
const RAMP_256 = [255, 252, 248, 153, 117, 81, 45];

/** Half-width of the highlight band along the diagonal. */
const SHINE_HALF_WIDTH = 0.18;

/** A white highlight band: `strength` in [0, 1] at diagonal position `pos`. */
export interface Shine {
	readonly strength: number;
	readonly pos: number;
}

/** Foreground SGR of the gradient at diagonal position `t` in [0, 1], under an optional highlight. */
export function gradientSgr(t: number, depth: ColorDepth, shine?: Shine): string {
	const intensity =
		shine && shine.strength > 0 ? Math.max(0, 1 - Math.abs(t - shine.pos) / SHINE_HALF_WIDTH) * shine.strength : 0;
	if (depth === "truecolor") {
		const at = t * (STOPS.length - 1);
		const i = Math.min(STOPS.length - 2, Math.floor(at));
		const f = at - i;
		const from = STOPS[i]!;
		const to = STOPS[i + 1]!;
		const channel = (c: number) => {
			const value = from[c]! + (to[c]! - from[c]!) * f;
			return Math.round(value + (255 - value) * intensity);
		};
		return `\x1b[38;2;${channel(0)};${channel(1)};${channel(2)}m`;
	}
	const index =
		intensity > 0.5
			? RAMP_256.length - 1
			: Math.min(RAMP_256.length - 1, Math.max(0, Math.floor(t * (RAMP_256.length - 1) + 0.5)));
	return `\x1b[38;5;${RAMP_256[index]}m`;
}

/** `art` painted with the gradient running top-left to bottom-right, shifted by `phase` (wrapping at 1). */
export function gradientArt(art: readonly string[], depth: ColorDepth, phase = 0, shine?: Shine): string[] {
	const width = Math.max(...art.map(row => row.length));
	const xSpan = Math.max(1, width - 1);
	const ySpan = Math.max(1, art.length - 1);
	const shift = ((phase % 1) + 1) % 1;
	return art.map((row, y) => {
		let out = "";
		for (let x = 0; x < row.length; x++) {
			const ch = row[x]!;
			if (ch === " ") {
				out += ch;
				continue;
			}
			const base = (x / xSpan + y / ySpan) / 2;
			out += `${gradientSgr(shift === 0 ? base : (base + shift) % 1, depth, shine)}${ch}\x1b[0m`;
		}
		return out;
	});
}

/** Build the 11×10 pixel grid for the mascot's current mood, gaze, and animation clock. */
function buildMascotGrid(state?: MascotState): string[] {
	const grid: string[][] = [
		[...".....A....."],
		[...".....S....."],
		[..."..HHHHHHH.."],
		[...".HBBBBBBBH."],
		[...".BFBBBBBFB."],
		[...".BFBBBBBFB."],
		[..."DBBBBBBBBBD"],
		[..."DDBBBBBBBDD"],
		[..."..DDDDDDD.."],
		[..."..........."],
	];

	const set = (y: number, x: number, key: string) => {
		if (y >= 0 && y < grid.length && x >= 0 && x < LOGO_WIDTH) {
			grid[y]![x] = key;
		}
	};

	const mood = state?.mood ?? "idle";
	const now = state?.now;

	// Antenna glow color
	let antennaKey = "A";
	if (mood === "command") {
		antennaKey = "C";
	} else if (mood === "thinking") {
		antennaKey = now !== undefined && Math.floor(now / 260) % 2 === 0 ? "C" : "A";
	} else if (mood === "happy" || mood === "wink") {
		antennaKey = now !== undefined && Math.floor(now / 180) % 2 === 0 ? "C" : "K";
	} else if (mood === "typing") {
		antennaKey = "K";
	} else if (now !== undefined) {
		// Gentle breathing glow in idle (~2.8s period)
		const breath = Math.sin((now / 2800) * Math.PI * 2);
		antennaKey = breath > 0.45 ? "K" : "A";
	}
	set(0, 5, antennaKey);

	// Determine eye position & blink
	let leftX = 3;
	let rightX = 7;
	let eyeTopY = 4;
	let eyeBotY = 5;
	let blinking = false;
	let winkRight = false;
	let happyEyes = false;

	if (mood === "happy") {
		happyEyes = true;
	} else if (mood === "wink") {
		winkRight = true;
	} else if (mood === "command") {
		happyEyes = true;
	} else if (mood === "thinking") {
		// Smooth scanning left -> center -> right -> center
		const step = now !== undefined ? Math.floor(now / 380) % 4 : 1;
		const offset = step === 0 ? -1 : step === 2 ? 1 : 0;
		leftX += offset;
		rightX += offset;
	} else if (mood === "typing") {
		const gaze = state?.gaze ?? "down-center";
		if (gaze === "down-left" || gaze === "left") {
			leftX = 2;
			rightX = 6;
		} else if (gaze === "down-right" || gaze === "right") {
			leftX = 4;
			rightX = 8;
		}
		if (gaze.startsWith("down")) {
			eyeTopY = 5;
			eyeBotY = 6;
		}
	} else if (now !== undefined) {
		// Natural idle blink every ~3.8s (170ms duration)
		const blinkCycle = now % 3800;
		if (blinkCycle > 3630) {
			blinking = true;
		} else {
			// Occasional curious glance left/right during idle (~9.5s loop)
			const glanceCycle = now % 9500;
			if (glanceCycle >= 4200 && glanceCycle < 5300) {
				leftX = 2;
				rightX = 6;
			} else if (glanceCycle >= 7000 && glanceCycle < 8100) {
				leftX = 4;
				rightX = 8;
			}
		}
	}

	// Paint eyes
	if (blinking) {
		set(5, leftX, "S");
		set(5, rightX, "S");
	} else if (happyEyes) {
		// Bright eyes with subtle cyan sparkle underneath
		set(4, leftX, "A");
		set(4, rightX, "A");
		set(5, leftX, "K");
		set(5, rightX, "K");
	} else if (winkRight) {
		set(4, leftX, "A");
		set(5, leftX, "A");
		set(5, rightX, "K");
	} else {
		set(eyeTopY, leftX, "A");
		set(eyeBotY, leftX, "A");
		set(eyeTopY, rightX, "A");
		set(eyeBotY, rightX, "A");
	}

	// Animated waving arms when happy/wink, or perked-up arms when typing a command
	if (mood === "happy" || mood === "wink") {
		const wavePhase = now !== undefined ? Math.floor(now / 220) % 2 : 0;
		if (wavePhase === 0) {
			// Left arm raised high!
			set(5, 0, "D");
			set(7, 0, ".");
		} else {
			// Right arm raised high!
			set(5, 10, "D");
			set(7, 10, ".");
		}
	} else if (mood === "command") {
		// Both arms perked up slightly
		set(5, 0, "D");
		set(5, 10, "D");
		set(7, 0, ".");
		set(7, 10, ".");
	}

	return grid.map(row => row.join(""));
}

function mascotSgr(key: string, layer: "fg" | "bg", t: number, depth: ColorDepth, shine?: Shine): string {
	const prefix = layer === "fg" ? 38 : 48;
	const intensity =
		key !== "A" && key !== "C" && shine && shine.strength > 0
			? Math.max(0, 1 - Math.abs(t - shine.pos) / SHINE_HALF_WIDTH) * shine.strength * 0.65
			: 0;
	if (depth === "truecolor") {
		const [r, g, b] = MASCOT_RGB[key] ?? MASCOT_RGB.B!;
		const lift = (v: number) => Math.round(v + (255 - v) * intensity);
		return `\x1b[${prefix};2;${lift(r)};${lift(g)};${lift(b)}m`;
	}
	const code = intensity > 0.35 ? 252 : (MASCOT_256[key] ?? 239);
	return `\x1b[${prefix};5;${code}m`;
}

/** Render the 11×10 Orion Desktop robot mascot into 5 half-block terminal rows. */
export function mascotArt(depth: ColorDepth, shine?: Shine, state?: MascotState): string[] {
	const pixels = buildMascotGrid(state);
	const xSpan = Math.max(1, LOGO_WIDTH - 1);
	const ySpan = Math.max(1, pixels.length - 1);
	const rows: string[] = [];

	for (let y = 0; y < pixels.length; y += 2) {
		const topRow = pixels[y]!;
		const botRow = pixels[y + 1] ?? ".".repeat(LOGO_WIDTH);
		let out = "";

		for (let x = 0; x < LOGO_WIDTH; x++) {
			const top = topRow[x] ?? ".";
			const bot = botRow[x] ?? ".";
			if (top === "." && bot === ".") {
				out += " ";
				continue;
			}
			const tTop = (x / xSpan + y / ySpan) / 2;
			const tBot = (x / xSpan + (y + 1) / ySpan) / 2;

			if (top !== "." && bot === ".") {
				out += `${mascotSgr(top, "fg", tTop, depth, shine)}▀\x1b[0m`;
			} else if (top === "." && bot !== ".") {
				out += `${mascotSgr(bot, "fg", tBot, depth, shine)}▄\x1b[0m`;
			} else if (top === bot) {
				out += `${mascotSgr(top, "fg", (tTop + tBot) / 2, depth, shine)}█\x1b[0m`;
			} else {
				out += `${mascotSgr(top, "fg", tTop, depth, shine)}${mascotSgr(bot, "bg", tBot, depth, shine)}▀\x1b[0m`;
			}
		}

		rows.push(out);
	}

	return rows;
}

/** Length of the intro animation. */
export const INTRO_MS = 3000;
/** Times the highlight crosses the logo during the intro. */
const INTRO_SHINE_PASSES = 3;

/** The mascot at intro progress `progress` in [0, 1): a glossy highlight sweep; at 1, the interactive/resting mascot. */
export function introLogo(progress: number, depth: ColorDepth, state?: MascotState): string[] {
	if (progress >= 1) return mascotArt(depth, undefined, state);
	const eased = 1 - (1 - progress) ** 3;
	const pos = (((progress * INTRO_SHINE_PASSES) % 1) + 1) % 1;
	return mascotArt(depth, { strength: (1 - eased) ** 1.5, pos }, state);
}
