import type { CompanionInputFieldBase } from '@companion-module/base'
import { CrewLanApiError } from './api.js'
import type { CrewLanState, PresenterDisplay, PresenterHold, PresenterLayout } from './types.js'

/**
 * Presenter as a remote: what the module asks of the Core, and what it makes of the answers.
 * The Core judges every act (who holds a display, what a connection may do); this file holds the
 * wire names, the pure reading of a display, and the table the actions are built from.
 */

/**
 * The wire ids of Presenter's requests, each sent only while the offer holds it (`CrewLanV2Client.ask`).
 *
 * What CrewLAN shows as _Notices_ is `notes` on the wire, with `showNote`, `clearNote`, `clearNotes` and
 * `noteId`: `/api/v2` never renames. The module's own ids follow the wire, so a placed key stays valid;
 * every text a person reads says notice. CrewLAN's app _Notes_ is something else and not in this module.
 */
export const presenterRequests = {
	beginOperating: 'presenter.command.beginOperating',
	endOperating: 'presenter.command.endOperating',
	showLayout: 'presenter.command.showLayout',
	stepLayout: 'presenter.command.stepLayout',
	previewLayout: 'presenter.command.previewLayout',
	stepPreview: 'presenter.command.stepPreview',
	showPreview: 'presenter.command.showPreview',
	showText: 'presenter.command.showText',
	clearText: 'presenter.command.clearText',
	setLines: 'presenter.command.setLines',
	showLine: 'presenter.command.showLine',
	stepLine: 'presenter.command.stepLine',
	showNote: 'presenter.command.showNote',
	clearNote: 'presenter.command.clearNote',
	clearNotes: 'presenter.command.clearNotes',
	showImage: 'presenter.command.showImage',
	setCountdown: 'presenter.command.setCountdown',
	startCountdown: 'presenter.command.startCountdown',
	stopCountdown: 'presenter.command.stopCountdown',
	adjustCountdown: 'presenter.command.adjustCountdown',
	runCountdownTo: 'presenter.command.runCountdownTo',
	setSwitch: 'presenter.command.setSwitch',
	toggleSwitch: 'presenter.command.toggleSwitch',
	resetField: 'presenter.command.resetField',
	resetDisplay: 'presenter.command.resetDisplay',
	listDisplays: 'presenter.query.listDisplays',
	getDisplay: 'presenter.query.getDisplay',
	listLayouts: 'presenter.query.listLayouts',
	listFolder: 'files.query.listFolder',
} as const

/**
 * The events a display's keys follow: every Presenter event but a layout's edit (`editStarted`,
 * `editEnded`), which a connection is never sent, and the file browser's, for the `presenter`
 * space's images. A Core that sends none changes nothing.
 */
export const presenterEventTypes = [
	'presenter.event.displayCreated',
	'presenter.event.displayUpdated',
	'presenter.event.displayRemoved',
	'presenter.event.layoutShown',
	'presenter.event.previewChanged',
	'presenter.event.fieldChanged',
	'presenter.event.operatorChanged',
	'presenter.event.layoutCreated',
	'presenter.event.layoutUpdated',
	'presenter.event.layoutRemoved',
	'presenter.event.layoutGroupCreated',
	'presenter.event.layoutGroupUpdated',
	'presenter.event.layoutGroupRemoved',
	'files.event.fileStored',
	'files.event.fileDiscarded',
	'files.event.folderCreated',
	'files.event.entryRenamed',
	'files.event.entryDeleted',
] as const

/** How long a first press on another's display stays an open question. */
export const takeOverWindowMs = 3000

/** How many folders of the `presenter` space the image walk reads before it stops. */
export const imageFolderLimit = 200

/** Whether the connection acts for a person, whose hold on a display the Core judges; a free or status-indicator connection acts for nobody. */
export function actsForPerson(state: Pick<CrewLanState, 'targetKind'>): boolean {
	return state.targetKind === 'identity'
}

export type Holder = 'me' | 'free' | 'other'

export function holderOf(display: PresenterDisplay, entityId: string | null): Holder {
	if (display.operator === null) {
		return 'free'
	}

	return display.operator.entityId === entityId ? 'me' : 'other'
}

/**
 * Whether a person's connection has to take control before its keys work: dimmed, by this. A
 * connection with no person behind it is never dimmed; its keys send as they are and the Core answers.
 */
export function lacksControl(state: Pick<CrewLanState, 'targetKind' | 'entityId'>, display: PresenterDisplay): boolean {
	return actsForPerson(state) && holderOf(display, state.entityId) !== 'me'
}

/** The layout chosen as next: the live one while the preview follows it, null for black. */
export function previewLayoutId(display: PresenterDisplay): string | null {
	return display.preview === null ? display.shown : display.preview.layoutId
}

/** Whether *Show* would change what the screens show. */
export function previewDiffers(display: PresenterDisplay): boolean {
	return display.preview !== null && display.preview.layoutId !== display.shown
}

export function layoutNameOf(layouts: readonly PresenterLayout[], layoutId: string | null): string {
	return layoutId === null ? 'Black' : (layouts.find((layout) => layout.id === layoutId)?.name ?? layoutId)
}

/** The display's value of a field, `{}` where nobody wrote it. */
export function fieldValue(display: PresenterDisplay, name: string): Record<string, unknown> {
	return display.fields?.[name] ?? {}
}

/** A countdown field as it stands at `now`: running until `endsAt`, or standing; `left` null where the display holds no value of it. */
export function countdownAt(
	display: PresenterDisplay,
	name: string,
	now: number,
): { running: boolean; left: number | null } {
	const value = fieldValue(display, name)

	if (typeof value.endsAt === 'string') {
		const endsAt = Date.parse(value.endsAt)

		if (!Number.isNaN(endsAt)) {
			return { running: endsAt > now, left: Math.max(0, Math.ceil((endsAt - now) / 1000)) }
		}
	}

	return { running: false, left: typeof value.seconds === 'number' ? value.seconds : null }
}

/** `mm:ss`, minutes past 99 kept whole; `hh:mm:ss` from an hour on. */
export function formatLeft(left: number | null): string {
	if (left === null) {
		return ''
	}

	const pad = (value: number) => String(value).padStart(2, '0')

	return left >= 3600
		? `${pad(Math.floor(left / 3600))}:${pad(Math.floor((left % 3600) / 60))}:${pad(left % 60)}`
		: `${pad(Math.floor(left / 60))}:${pad(left % 60)}`
}

/** Whether a switch field is on, as the display's value says; the layout's default is not known here. */
export function switchOn(display: PresenterDisplay, name: string): boolean {
	return fieldValue(display, name).on === true
}

/** The image a field shows, or null for none or no value. */
export function imageShown(display: PresenterDisplay, name: string): string | null {
	const fileId = fieldValue(display, name).fileId

	return typeof fileId === 'string' ? fileId : null
}

/** The text of the control key: who holds the display, from the participants' names. */
export function controlText(
	display: PresenterDisplay,
	entityId: string | null,
	names: Readonly<Record<string, string>>,
	armed: PresenterHold | null,
): string {
	const holder = holderOf(display, entityId)

	if (holder === 'free') {
		return 'Free'
	}

	if (holder === 'me') {
		return 'You'
	}

	const name = names[display.operator?.entityId ?? ''] ?? 'Another'

	return armed === null ? name : `Take from ${name}?`
}

/** A variable id is letters, digits, `-` and `_`: what else a name holds becomes `_`. */
export function variableSafe(text: string): string {
	return text.replaceAll(/[^A-Za-z0-9_-]/gu, '_')
}

/** The id of a display's variable: `display_<hex>_<suffix>`, its `dsp-` stripped. */
export function displayVariable(displayId: string, suffix: string): string {
	return `display_${variableSafe(displayId.replace(/^dsp-/u, ''))}_${suffix}`
}

/** The id of a countdown's time-left variable. */
export function countdownVariable(displayId: string, field: string): string {
	return displayVariable(displayId, `countdown_${variableSafe(field)}`)
}

/** The next occurrence of a time of day `HH:MM` at or after `now`, in the Companion computer's zone, as an instant; null where it is no time. */
export function nextTimeOfDay(text: string, now: number): string | null {
	const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/u.exec(text.trim())

	if (match === null) {
		return null
	}

	const at = new Date(now)

	at.setHours(Number(match[1]), Number(match[2]), Number(match[3] ?? 0), 0)

	if (at.getTime() <= now) {
		at.setDate(at.getDate() + 1)
	}

	return at.toISOString()
}

type OptionValue = string | number | boolean | undefined
export type PresenterOptions = Readonly<Record<string, OptionValue>>

/** What an act needs chosen beside the display: a layout, a field of a kind, or neither. */
export interface PresenterActSpec {
	name: string
	description: string
	wireId: string
	/** The act writes a field: a layout (or the live one) and a field of this kind are chosen. */
	fieldKind?: 'text' | 'notes' | 'image' | 'countdown' | 'switch' | 'any'
	/** The act names a layout of its own, `black` allowed where it says. */
	layout?: 'layout' | 'layout-or-black'
	extra?: CompanionInputFieldBase[]
	/** The request's body beyond `displayId`, `layoutId` and `field`; throws a sentence where an option is unusable. */
	body?: (options: PresenterOptions, now: number) => Record<string, unknown>
}

const stepBy = (label: string): CompanionInputFieldBase[] => [
	{
		id: 'by',
		type: 'dropdown',
		label,
		default: 1,
		choices: [
			{ id: 1, label: 'Next' },
			{ id: -1, label: 'Previous' },
		],
	} as unknown as CompanionInputFieldBase,
]

/** An option the key holds that cannot be sent: refused here, as a client error, which leaves the connection alone. */
const invalidOption = (message: string): CrewLanApiError =>
	new CrewLanApiError(message, null, 'client', 'invalid_option')

const whole = (options: PresenterOptions, key: string, min: number, max: number): number => {
	const value = Number(options[key])

	if (!Number.isInteger(value) || value < min || value > max) {
		throw invalidOption(`${key} must be a whole number from ${String(min)} to ${String(max)}.`)
	}

	return value
}

const stepOf = (options: PresenterOptions): number => (Number(options.by) < 0 ? -1 : 1)

/** The actions beside the control key, by id: one per request item 205 offers to a connection but the two that take and release a display. */
export const presenterActs = {
	presenter_show_layout: {
		name: 'Presenter: Show Layout',
		description: 'Puts a layout, or black, on the screens of a display at once.',
		wireId: presenterRequests.showLayout,
		layout: 'layout-or-black',
		body: () => ({}),
	},
	presenter_step_layout: {
		name: 'Presenter: Step Live Layout',
		description: "Moves the live layout one step through the display's layouts.",
		wireId: presenterRequests.stepLayout,
		extra: stepBy('Step'),
		body: (options) => ({ by: stepOf(options) }),
	},
	presenter_preview_layout: {
		name: 'Presenter: Choose Next Layout',
		description: 'Loads a layout, or black, into the preview, as the next layout, without showing it.',
		wireId: presenterRequests.previewLayout,
		layout: 'layout-or-black',
		body: () => ({}),
	},
	presenter_step_preview: {
		name: 'Presenter: Step Next Layout',
		description: "Moves the next layout one step through the display's layouts and black.",
		wireId: presenterRequests.stepPreview,
		extra: stepBy('Step'),
		body: (options) => ({ by: stepOf(options) }),
	},
	presenter_show_preview: {
		name: 'Presenter: Show Next Layout',
		description: 'Puts the layout chosen as next on the screens.',
		wireId: presenterRequests.showPreview,
	},
	presenter_show_text: {
		name: 'Presenter: Show Text',
		description: "Shows a text in a layout's text field.",
		wireId: presenterRequests.showText,
		fieldKind: 'text',
		extra: [
			{
				id: 'text',
				type: 'textinput',
				label: 'Text',
				default: '',
				useVariables: true,
			} as unknown as CompanionInputFieldBase,
		],
		body: (options) => ({ text: String(options.text ?? '') }),
	},
	presenter_clear_text: {
		name: 'Presenter: Clear Text',
		description: "Clears a layout's text field.",
		wireId: presenterRequests.clearText,
		fieldKind: 'text',
	},
	presenter_set_lines: {
		name: 'Presenter: Set Prepared Lines',
		description: "Replaces a text field's prepared lines, one per line of the text.",
		wireId: presenterRequests.setLines,
		fieldKind: 'text',
		extra: [
			{
				id: 'lines',
				type: 'textinput',
				label: 'Lines',
				default: '',
				multiline: true,
			} as unknown as CompanionInputFieldBase,
		],
		body: (options) => ({
			lines: String(options.lines ?? '')
				.split('\n')
				.filter((line) => line.length > 0),
		}),
	},
	presenter_show_line: {
		name: 'Presenter: Show Prepared Line',
		description: "Shows one of a text field's prepared lines, counted from 1.",
		wireId: presenterRequests.showLine,
		fieldKind: 'text',
		extra: [
			{ id: 'line', type: 'number', label: 'Line', default: 1, min: 1, max: 500 } as unknown as CompanionInputFieldBase,
		],
		body: (options) => ({ index: whole(options, 'line', 1, 500) - 1 }),
	},
	presenter_step_line: {
		name: 'Presenter: Step Prepared Line',
		description: "Shows the next or the previous of a text field's prepared lines.",
		wireId: presenterRequests.stepLine,
		fieldKind: 'text',
		extra: stepBy('Step'),
		body: (options) => ({ by: stepOf(options) }),
	},
	presenter_show_note: {
		name: 'Presenter: Show Notice',
		description: "Shows a notice in a layout's notices field.",
		wireId: presenterRequests.showNote,
		fieldKind: 'notes',
		extra: [
			{
				id: 'text',
				type: 'textinput',
				label: 'Text',
				default: '',
				useVariables: true,
			} as unknown as CompanionInputFieldBase,
			{
				id: 'style',
				type: 'textinput',
				label: 'Style id (empty for the first)',
				default: '',
			} as unknown as CompanionInputFieldBase,
			{
				id: 'seconds',
				type: 'number',
				label: 'Seconds up (0 until cleared)',
				default: 0,
				min: 0,
				max: 3600,
			} as unknown as CompanionInputFieldBase,
			{
				id: 'replace',
				type: 'checkbox',
				label: 'Replace the notices up',
				default: false,
			} as unknown as CompanionInputFieldBase,
		],
		body: (options) => {
			const style = String(options.style ?? '').trim()
			const seconds = Number(options.seconds ?? 0)

			return {
				text: String(options.text ?? ''),
				...(style.length > 0 ? { style } : {}),
				...(seconds > 0 ? { seconds } : {}),
				replace: options.replace === true,
			}
		},
	},
	presenter_clear_note: {
		name: 'Presenter: Clear Notice',
		description: 'Clears one notice shown, by its identifier.',
		wireId: presenterRequests.clearNote,
		fieldKind: 'notes',
		extra: [{ id: 'noteId', type: 'textinput', label: 'Notice id', default: '' } as unknown as CompanionInputFieldBase],
		body: (options) => ({ noteId: String(options.noteId ?? '') }),
	},
	presenter_clear_notes: {
		name: 'Presenter: Clear All Notices',
		description: "Clears every notice of a layout's notices field.",
		wireId: presenterRequests.clearNotes,
		fieldKind: 'notes',
	},
	presenter_show_image: {
		name: 'Presenter: Show Image',
		description: "Shows an image of Presenter's images in an image field, or none.",
		wireId: presenterRequests.showImage,
		fieldKind: 'image',
		body: (options) => ({ fileId: String(options.fileId ?? '') === '' ? null : String(options.fileId) }),
	},
	presenter_set_countdown: {
		name: 'Presenter: Set Countdown',
		description: 'Sets a countdown to a duration, or runs it down to a time of day.',
		wireId: presenterRequests.setCountdown,
		fieldKind: 'countdown',
		extra: [
			{
				id: 'mode',
				type: 'dropdown',
				label: 'Set to',
				default: 'duration',
				choices: [
					{ id: 'duration', label: 'A duration' },
					{ id: 'time', label: 'A time of day, run down to it' },
				],
			} as unknown as CompanionInputFieldBase,
			{
				id: 'minutes',
				type: 'number',
				label: 'Minutes',
				default: 5,
				min: 0,
				max: 1440,
			} as unknown as CompanionInputFieldBase,
			{
				id: 'secondsPart',
				type: 'number',
				label: 'Seconds',
				default: 0,
				min: 0,
				max: 59,
			} as unknown as CompanionInputFieldBase,
			{
				id: 'time',
				type: 'textinput',
				label: 'Time of day (HH:MM, this computer’s time zone)',
				default: '12:00',
			} as unknown as CompanionInputFieldBase,
		],
	},
	presenter_start_countdown: {
		name: 'Presenter: Start Countdown',
		description: 'Starts a countdown from the time it stands at.',
		wireId: presenterRequests.startCountdown,
		fieldKind: 'countdown',
	},
	presenter_stop_countdown: {
		name: 'Presenter: Stop Countdown',
		description: 'Stops a countdown at the time left.',
		wireId: presenterRequests.stopCountdown,
		fieldKind: 'countdown',
	},
	presenter_adjust_countdown: {
		name: 'Presenter: Adjust Countdown',
		description: 'Adds seconds to a countdown, or takes them away where negative.',
		wireId: presenterRequests.adjustCountdown,
		fieldKind: 'countdown',
		extra: [
			{
				id: 'seconds',
				type: 'number',
				label: 'Seconds',
				default: 60,
				min: -86400,
				max: 86400,
			} as unknown as CompanionInputFieldBase,
		],
		body: (options) => ({ seconds: whole(options, 'seconds', -86400, 86400) }),
	},
	presenter_set_switch: {
		name: 'Presenter: Set Switch',
		description: 'Turns a switch on or off.',
		wireId: presenterRequests.setSwitch,
		fieldKind: 'switch',
		extra: [{ id: 'on', type: 'checkbox', label: 'On', default: true } as unknown as CompanionInputFieldBase],
		body: (options) => ({ on: options.on === true }),
	},
	presenter_toggle_switch: {
		name: 'Presenter: Toggle Switch',
		description: 'Turns a switch on where it is off and off where it is on.',
		wireId: presenterRequests.toggleSwitch,
		fieldKind: 'switch',
	},
	presenter_reset_field: {
		name: 'Presenter: Reset Field',
		description: "Removes a field's value, so each layout draws its default again.",
		wireId: presenterRequests.resetField,
		fieldKind: 'any',
	},
	presenter_reset_display: {
		name: 'Presenter: Reset Display',
		description: "Removes every field's value of a display.",
		wireId: presenterRequests.resetDisplay,
	},
} satisfies Record<string, PresenterActSpec>

export type PresenterActId = keyof typeof presenterActs

/**
 * A countdown's *Set* body: a duration as `seconds` for `setCountdown`, a time of day as `at` for
 * `runCountdownTo`. Which request goes is the option's, so the action sends one or the other.
 */
export function countdownSetRequest(
	options: PresenterOptions,
	now: number,
): { wireId: string; body: Record<string, unknown> } {
	if (options.mode === 'time') {
		const at = nextTimeOfDay(String(options.time ?? ''), now)

		if (at === null) {
			throw invalidOption('The time of day must be written HH:MM.')
		}

		return { wireId: presenterRequests.runCountdownTo, body: { at } }
	}

	return {
		wireId: presenterRequests.setCountdown,
		body: { seconds: whole(options, 'minutes', 0, 1440) * 60 + whole(options, 'secondsPart', 0, 59) },
	}
}
