/** @jsxImportSource @oh-my-pi/pi-tui */
/**
 * The welcome card (`omp.welcome`): the lockup — the omp mark beside the
 * `omp` wordmark with the version (and any self-update activity) under it —
 * and the session's tip.
 *
 * Terminal look (`src/ui/styles/welcome/welcome.ts`): the gradient logo and
 * half-block wordmark centered, the tip under it. The intro sweeps the
 * logo's gradient on the terminal clock for {@link INTRO_MS} from
 * `introStart`; a native terminal animates its own builtin mark.
 */
import { type Accessor, computed, type JSXNode, Show, type Signal, signal } from "@oh-my-pi/pi-tui";
import type { TspSpan, TspText } from "@oh-my-pi/pi-wire";
import type { VersionUpdate } from "../../modes/view-model/prompt/welcome";
import "../styles/welcome";
import { INTRO_MS, type MascotGaze, type MascotMood } from "./logo";
import { isNewTip, type TipKeyStyle, tipText } from "./tips";

export type { VersionUpdate };

/** Live interactive state for the Orion CLI mascot. */
export type WelcomeMascot = {
	readonly mood: MascotMood;
	readonly gaze?: MascotGaze;
	/** Keep repainting on the terminal clock (blinking, glances, antenna breathing, wave). */
	readonly animate?: boolean;
};

/** Terminal look facts of the card. */
export type WelcomeLook = {
	readonly version: string;
	readonly update: VersionUpdate | null;
	/** Terminal-clock ms the intro started; null at rest. */
	readonly introStart: number | null;
	/** The tip body (keys formatted, links as `link` spans). */
	readonly tip?: TspText;
	/** The tip is a `[NEW]` one (a rainbow tag follows it). */
	readonly isNew?: boolean;
	/** Interactive mascot expression & animation flags. */
	readonly mascot?: WelcomeMascot;
};

/** Download percent, floored so 100% means every byte arrived. */
export function updatePercent(fraction: number): string {
	return `${Math.floor(Math.min(1, Math.max(0, fraction)) * 100)}%`;
}

/** Tone of an update: accent while running, success when ready, warning when failed. */
export function updateTone(update: VersionUpdate): "accent" | "success" | "warning" {
	return update.phase === "ready" ? "success" : update.phase === "failed" ? "warning" : "accent";
}

/** Native spans of an update after the version. */
function updateSpans(update: VersionUpdate): TspSpan[] {
	const tone = updateTone(update);
	const head: TspSpan = { t: ` → v${update.version}`, s: `${tone} mono` };
	if (update.phase === "ready") return [head, { t: " next launch", s: tone }];
	if (update.phase === "failed") return [head, { t: " update failed", s: tone }];
	if (update.fraction === undefined) return [head, { t: " updating…", s: "muted" }];
	return [head, { t: ` ${updatePercent(update.fraction)}`, s: `${tone} mono` }];
}

export interface WelcomeProps {
	readonly version: Accessor<string>;
	readonly update: Accessor<VersionUpdate | null>;
	/** The tips.txt line of the session (see `welcomeTip`); undefined shows none. */
	readonly tip: Accessor<string | undefined>;
	/** How the tip's keys read. */
	readonly keys: Accessor<TipKeyStyle>;
	/** Terminal-clock ms the intro started; null at rest. */
	readonly introStart: Accessor<number | null>;
	/** Optional live interactive mascot state (typing, thinking, poke, idle animation). */
	readonly mascot?: Accessor<WelcomeMascot | undefined>;
	/** Optional click handler to poke/interact with the mascot. */
	readonly onPoke?: () => void;
}

export function Welcome(props: WelcomeProps): JSXNode {
	const body = computed(() => {
		const tip = props.tip();
		return tip === undefined ? undefined : tipText(tip, props.keys());
	});
	const look = (): WelcomeLook => {
		const tip = props.tip();
		const text = body();
		const mascot = props.mascot?.();
		return {
			version: props.version(),
			update: props.update(),
			introStart: props.introStart(),
			...(tip !== undefined && text !== undefined ? { tip: text, isNew: isNewTip(tip) } : {}),
			...(mascot !== undefined ? { mascot } : {}),
		};
	};
	return (
		<card
			role="omp.welcome"
			term={look}
			actions={props.onPoke ? { click: "mascot.poke" } : undefined}
			onAction={props.onPoke ? (action: string) => {
				if (action === "mascot.poke") props.onPoke?.();
			} : undefined}
		>
			<row key="lockup" role="omp.welcome.lockup" align="center" gap="md">
				<image key="logo" role="omp.welcome.logo" builtin="omp" alt="orion" w={128} />
				<col key="mark" role="omp.welcome.mark">
					<text
						key="omp.welcome.wordmark"
						role="omp.welcome.wordmark"
						spans={[{ t: "orion", s: "strong" }]}
						wrap="none"
					/>
					<text
						key="omp.welcome.version"
						role="omp.welcome.version"
						spans={() => {
							const update = props.update();
							const version: TspSpan = { t: `v${props.version()}`, s: "dim mono" };
							return update ? [version, ...updateSpans(update)] : [version];
						}}
						wrap="none"
					/>
				</col>
			</row>
			<Show when={() => props.tip() !== undefined}>
				<row key="tip" role="omp.welcome.tip" align="start" gap="sm">
					<icon role="omp.welcome.tip-icon" name="lightbulb" />
					<text
						role="omp.welcome.tip-text"
						text={() => {
							const text = body();
							return typeof text === "string" ? text : undefined;
						}}
						spans={() => {
							const text = body();
							return typeof text === "string" ? undefined : text;
						}}
						wrap="word"
					/>
					<Show when={() => isNewTip(props.tip() ?? "")}>
						<shimmer role="omp.welcome.new" text="New" />
					</Show>
				</row>
			</Show>
		</card>
	);
}

/**
 * The welcome card's state: version, update activity, the latched tip and the
 * intro. `playIntro` starts the sweep on the terminal clock and settles it
 * after {@link INTRO_MS}; a card built with an intro due stays {@link live}
 * until the intro played or was skipped.
 */
const POKE_DURATION_MS = 1800;

export class WelcomeModel {
	readonly version: Signal<string>;
	readonly update = signal<VersionUpdate | null>(null);
	readonly introStart = signal<number | null>(null);
	/** Active poke reaction mood ("happy" | "wink") when user clicks the mascot, or null at rest. */
	readonly pokeMood = signal<"happy" | "wink" | null>(null);
	/** An intro is due: whoever owns startup will {@link playIntro} or {@link skipIntro}. */
	readonly #introDue: Signal<boolean>;
	readonly #interactive: Accessor<boolean>;
	#timer: Timer | undefined;
	#pokeTimer: Timer | undefined;
	#pokeCount = 0;

	/**
	 * Whether the card may still change: an intro is due or playing, or interactive mascot animation is active.
	 * Its transcript block holds its settle meanwhile, so a terminal keeps repainting it instead of retiring it to history.
	 */
	readonly live: Accessor<boolean> = () => this.#introDue() || this.introStart() !== null || this.#interactive();

	constructor(version: string, options?: { readonly intro?: boolean; readonly interactive?: Accessor<boolean> }) {
		this.version = signal(version);
		this.#introDue = signal(options?.intro === true);
		this.#interactive = options?.interactive ?? (() => false);
	}

	/** Play the intro from `now` (terminal clock); replays when already playing. */
	playIntro(now = Date.now()): void {
		clearTimeout(this.#timer);
		// Start before clearing the due mark: the card never reads as still in between.
		this.introStart.set(now);
		this.#introDue.set(false);
		this.#timer = setTimeout(() => this.stopIntro(), INTRO_MS);
	}

	/** Poke/click the Orion mascot: cycles happy wave & playful wink + triggers a fresh shine sweep. */
	poke(now = Date.now()): void {
		clearTimeout(this.#pokeTimer);
		this.#pokeCount += 1;
		this.pokeMood.set(this.#pokeCount % 2 === 1 ? "happy" : "wink");
		this.playIntro(now);
		this.#pokeTimer = setTimeout(() => {
			this.pokeMood.set(null);
			this.#pokeTimer = undefined;
		}, POKE_DURATION_MS);
	}

	/** Settle on the resting logo now. */
	stopIntro(): void {
		clearTimeout(this.#timer);
		this.#timer = undefined;
		this.#introDue.set(false);
		this.introStart.set(null);
	}

	/** No intro this launch (a resumed session, a native terminal): the card is final as it is. */
	skipIntro(): void {
		this.#introDue.set(false);
	}
}
