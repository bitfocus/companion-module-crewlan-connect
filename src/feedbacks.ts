import { combineRgb, type CompanionInputFieldDropdown } from '@companion-module/base'
import { displayOption, fieldOption, groupOption, indicatorOption, layoutOption } from './actions.js'
import { wireRequests } from './api-v2.js'
import { macroIdRegex, statusIdRegex } from './config.js'
import type ModuleInstance from './main.js'
import {
	countdownAt,
	imageShown,
	lacksControl,
	holderOf,
	previewDiffers,
	previewLayoutId,
	switchOn,
} from './presenter.js'
import type { CrewLanState, PresenterDisplay } from './types.js'
import { getCompanionMacroStyle, getCompanionStatusStyle } from './button-style.js'

export type FeedbacksSchema = {
	connection_ok: { type: 'boolean'; options: Record<string, never> }
	status_is: { type: 'boolean'; options: { statusId: string } }
	status_style: { type: 'advanced'; options: { statusId: string } }
	listen_enabled: { type: 'boolean'; options: Record<string, never> }
	listen_available: { type: 'boolean'; options: Record<string, never> }
	listen_muted: { type: 'boolean'; options: Record<string, never> }
	talk_enabled: { type: 'boolean'; options: Record<string, never> }
	talk_available: { type: 'boolean'; options: Record<string, never> }
	talk_push_active: { type: 'boolean'; options: Record<string, never> }
	talk_latch_active: { type: 'boolean'; options: Record<string, never> }
	talk_active: { type: 'boolean'; options: Record<string, never> }
	talk_live: { type: 'boolean'; options: Record<string, never> }
	macro_running: { type: 'boolean'; options: { macroId: string } }
	macro_style: { type: 'advanced'; options: { macroId: string } }
	connection_ready: { type: 'boolean'; options: Record<string, never> }
	input_muted: { type: 'boolean'; options: Record<string, never> }
	group_talk_available: { type: 'boolean'; options: { groupId: string } }
	group_talk_active: { type: 'boolean'; options: { groupId: string; talkKey: TalkKeyFilter } }
	group_muted: { type: 'boolean'; options: { groupId: string } }
	call_ringing: { type: 'boolean'; options: Record<string, never> }
	call_calling: { type: 'boolean'; options: Record<string, never> }
	call_active: { type: 'boolean'; options: Record<string, never> }
	answer_available: { type: 'boolean'; options: Record<string, never> }
	call_talk_available: { type: 'boolean'; options: Record<string, never> }
	call_talk_active: { type: 'boolean'; options: { talkKey: TalkKeyFilter } }
	group_member: { type: 'boolean'; options: { groupId: string } }
	indicator_status_is: { type: 'boolean'; options: { indicatorId: string; statusId: string } }
	indicator_ready: { type: 'boolean'; options: { indicatorId: string; statusId: string } }
	display_live: { type: 'boolean'; options: { displayId: string; layoutId: string } }
	display_preview: { type: 'boolean'; options: { displayId: string; layoutId: string } }
	display_preview_differs: { type: 'boolean'; options: { displayId: string } }
	display_controlled_by_me: { type: 'boolean'; options: { displayId: string } }
	display_take_over_asked: { type: 'boolean'; options: { displayId: string } }
	display_operable: { type: 'boolean'; options: { displayId: string } }
	display_switch_on: { type: 'boolean'; options: { displayId: string; field: string } }
	display_countdown_running: { type: 'boolean'; options: { displayId: string; field: string } }
	display_image_shown: { type: 'boolean'; options: { displayId: string; field: string; fileId: string } }
}

function displayOf(self: ModuleInstance, displayId: unknown): PresenterDisplay | undefined {
	return self.getCrewLanState().presenter?.displays.find((display) => display.id === displayId)
}

/** A layout option's value as a layout id: `black` and none are black, null. */
function layoutIdOf(value: unknown): string | null {
	return typeof value === 'string' && value !== 'black' && value !== '' ? value : null
}

function isCurrentStatus(self: ModuleInstance, statusId: string): boolean {
	const currentStatus = self.getCrewLanState().status

	return statusId.length > 0 && (currentStatus?.selectedStatusId === statusId || currentStatus?.status.id === statusId)
}

/** Whether the connection's offer holds `wireId` now; over v1, which says no offer, always. */
export function isOffered(state: CrewLanState, wireId: string): boolean {
	return state.requests === null || state.requests.includes(wireId)
}

/**
 * Connected, the connection's target attends, and CrewLAN offers every request the actions on the
 * button `controlId` send, so it accepts the button's presses. A button the module knows no action
 * of, or one read with no control, asks the first two alone.
 *
 * Only the readiness feedbacks read this; the state feedbacks say what CrewLAN reports, ready or
 * not, so a 1.x button and its `$(crewlan:…)` variable agree. A preset greys a key that is not
 * ready by its last feedback, its readiness feedback inverted with the offline style, which paints
 * over every state feedback before it — a key placed before CrewLAN withdrew its request included.
 */
export function isConnectionReady(self: ModuleInstance, controlId?: string): boolean {
	const state = self.getCrewLanState()

	return state.connected && state.ownerPresent && self.isControlOffered(controlId)
}

type TalkKeyFilter = 'any' | 'push' | 'latch'

/** Which key lights a group's or the call's Talk button, as Global Talk has a feedback for each. */
const talkKeyOption: CompanionInputFieldDropdown<'talkKey', TalkKeyFilter> = {
	id: 'talkKey',
	type: 'dropdown',
	label: 'Key',
	default: 'any',
	choices: [
		{ id: 'any', label: 'Push or latch' },
		{ id: 'push', label: 'Push' },
		{ id: 'latch', label: 'Latch' },
	],
	disableAutoExpression: true,
}

/** Held, by the key the option names; a button placed before the option existed has none and takes either. */
function heldBy(held: boolean, talkKey: 'push' | 'latch' | null, wanted: unknown): boolean {
	return held && (wanted === 'push' || wanted === 'latch' ? talkKey === wanted : true)
}

function intercomGroup(self: ModuleInstance, groupId: string | undefined) {
	return self.getCrewLanState().intercom?.groups.find((group) => group.id === groupId)
}

/** What a talk key and *Answer* need: ready, with an audio connection. A direct call takes no talk key away. */
function intercomKeysAvailable(self: ModuleInstance, controlId: string | undefined): boolean {
	return isConnectionReady(self, controlId) && self.getCrewLanState().intercom?.audioConnected === true
}

function indicatorOf(self: ModuleInstance, indicatorId: unknown) {
	return self.getCrewLanState().indicators.find((indicator) => indicator.id === indicatorId)
}

/** The status picker of the indicator feedbacks, as the action's. */
function indicatorStatusOption(self: ModuleInstance) {
	return {
		id: 'statusId',
		type: 'dropdown',
		label: 'Status',
		default: self.getDefaultStatusChoice(),
		choices: self.getIndicatorStatusChoices(),
		allowCustom: true,
		regex: statusIdRegex,
		tooltip: 'Pick a CrewLAN status, or type a status id to configure the button before the connection is up.',
		description: 'Status ids can be typed, so buttons can be built before the connection is up.',
	} as const
}

export function UpdateFeedbacks(self: ModuleInstance): void {
	const blue = { bgcolor: combineRgb(41, 121, 255), color: combineRgb(255, 255, 255) }
	const red = { bgcolor: combineRgb(207, 41, 41), color: combineRgb(255, 255, 255) }
	const green = { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) }

	self.setFeedbackDefinitions({
		display_live: {
			name: 'Display: Layout Is Live',
			description: 'True while the layout, or black, is what the display shows. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: red,
			options: [displayOption(self), layoutOption(self, true)],
			callback: (feedback) =>
				displayOf(self, feedback.options.displayId)?.shown === layoutIdOf(feedback.options.layoutId),
		},
		display_preview: {
			name: 'Display: Layout Is Next',
			description: 'True while the layout, or black, is the one chosen as next. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: blue,
			options: [displayOption(self), layoutOption(self, true)],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && previewLayoutId(display) === layoutIdOf(feedback.options.layoutId)
			},
		},
		display_preview_differs: {
			name: 'Display: Next Differs From Live',
			description:
				'True while the layout chosen as next is not the one the display shows, so Show would change it. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: blue,
			options: [displayOption(self)],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && previewDiffers(display)
			},
		},
		display_controlled_by_me: {
			name: 'Display: Controlled By Me',
			description: 'True while the participant this connection acts for controls the display. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: green,
			options: [displayOption(self)],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && holderOf(display, self.getCrewLanState().entityId) === 'me'
			},
		},
		display_take_over_asked: {
			name: 'Display: Take-over Asked',
			description: 'Blinks while the control key asks whether to take the display from another. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(255, 152, 0), color: combineRgb(0, 0, 0) },
			options: [displayOption(self)],
			callback: (feedback) =>
				self.getTakeOverAsked(String(feedback.options.displayId ?? '')) !== null && self.isBlinkOn(),
		},
		display_operable: {
			name: 'Display: Operable By This Connection',
			description:
				'False while the participant this connection acts for does not control the display, so its keys dim; a connection with no participant behind it is always operable. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: green,
			options: [displayOption(self)],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && !lacksControl(self.getCrewLanState(), display)
			},
		},
		display_switch_on: {
			name: 'Display: Switch Is On',
			description: 'True while the switch field is on. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: green,
			options: [displayOption(self), fieldOption(self, 'switch')],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && switchOn(display, String(feedback.options.field ?? ''))
			},
		},
		display_countdown_running: {
			name: 'Display: Countdown Is Running',
			description: 'True while the countdown field runs. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: green,
			options: [displayOption(self), fieldOption(self, 'countdown')],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)

				return display !== undefined && countdownAt(display, String(feedback.options.field ?? ''), Date.now()).running
			},
		},
		display_image_shown: {
			name: 'Display: Image Is Shown',
			description: 'True while the image field shows the image, or none. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: green,
			options: [
				displayOption(self),
				fieldOption(self, 'image'),
				{
					id: 'fileId',
					type: 'dropdown',
					label: 'Image',
					default: '',
					choices: [
						{ id: '', label: 'None' },
						...(self.getCrewLanState().presenter?.images ?? []).map((image) => ({ id: image.id, label: image.name })),
					],
					allowCustom: true,
				},
			],
			callback: (feedback) => {
				const display = displayOf(self, feedback.options.displayId)
				const wanted = String(feedback.options.fileId ?? '')

				return display !== undefined && (imageShown(display, String(feedback.options.field ?? '')) ?? '') === wanted
			},
		},
		connection_ok: {
			name: 'Connection OK',
			description: 'True while the module is connected to CrewLAN and the entity snapshot is loaded.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(48, 167, 91),
				color: combineRgb(255, 255, 255),
			},
			options: [],
			callback: () => self.getCrewLanState().connected,
		},
		connection_ready: {
			name: 'Connection Ready',
			description:
				'True while the module is connected and the participant is present at a Client, so CrewLAN accepts its presses.',
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(48, 167, 91),
				color: combineRgb(255, 255, 255),
			},
			options: [],
			callback: (feedback) => isConnectionReady(self, feedback.controlId),
		},
		status_is: {
			name: 'Current Status Is',
			description: "True when the selected status is the entity's current status.",
			type: 'boolean',
			defaultStyle: {
				bgcolor: combineRgb(41, 121, 255),
				color: combineRgb(255, 255, 255),
			},
			options: [
				{
					id: 'statusId',
					type: 'dropdown',
					label: 'Status',
					default: self.getDefaultStatusChoice(),
					choices: self.getStatusChoices(),
					allowCustom: true,
					regex: statusIdRegex,
					tooltip: 'Pick a CrewLAN status, or type a status id to configure the button before the connection is up.',
					description: 'Status ids can be typed, so buttons can be built before the connection is up.',
				},
			],
			callback: (feedback) => {
				const statusId = String(feedback.options.statusId ?? '')

				return isCurrentStatus(self, statusId)
			},
		},
		status_style: {
			name: 'Current Status Style',
			description:
				'Paints the button with the label and colours CrewLAN publishes for the selected status, dimmed while it is not the current one.',
			type: 'advanced',
			options: [
				{
					id: 'statusId',
					type: 'dropdown',
					label: 'Status',
					default: self.getDefaultStatusChoice(),
					choices: self.getStatusChoices(),
					allowCustom: true,
					regex: statusIdRegex,
					tooltip: 'Pick a CrewLAN status, or type a status id to configure the button before the connection is up.',
					description: 'Status ids can be typed, so buttons can be built before the connection is up.',
				},
			],
			callback: (feedback) => {
				const statusId = String(feedback.options.statusId ?? '')
				const status = self.getCrewLanState().statuses.find((candidate) => candidate.id === statusId)

				if (status === undefined) {
					return {}
				}

				// Only text and colours are overridden; size and the top bar stay under the user's control.
				return getCompanionStatusStyle(status, isCurrentStatus(self, statusId))
			},
		},
		listen_enabled: {
			name: 'Output Enabled',
			description: 'True when the Output is enabled for this entity.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.listen.enabled === true,
		},
		listen_available: {
			name: 'Output Available',
			description: 'True when the Output is available in the current workspace.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.listen.available === true,
		},
		listen_muted: {
			name: 'Output Muted',
			description: 'True while the Output is muted.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(244, 67, 54), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.listen.muted === true,
		},
		talk_enabled: {
			name: 'Global Talk Enabled',
			description: 'True when Global Talk is enabled for this entity.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.talk.enabled === true,
		},
		talk_available: {
			name: 'Global Talk Available',
			description: 'True when Global Talk can be pressed: the participant holds an audio connection.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.talk.available === true,
		},
		talk_push_active: {
			name: 'Global Talk Push Active',
			description: 'True while Global Talk is active and was opened in push mode.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => {
				const talk = self.getCrewLanState().controls?.shoutbox.talk

				return talk?.active === true && talk.controlMode === 'push'
			},
		},
		talk_latch_active: {
			name: 'Global Talk Latch Active',
			description: 'True while Global Talk is active and was opened in latch mode.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => {
				const talk = self.getCrewLanState().controls?.shoutbox.talk

				return talk?.active === true && talk.controlMode === 'latch'
			},
		},
		talk_active: {
			name: 'Global Talk Active',
			description: 'True while Global Talk is active, in either push or latch mode.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(255, 152, 0), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.talk.active === true,
		},
		macro_running: {
			name: 'Macro Running',
			description: 'True while the selected macro is running.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [
				{
					id: 'macroId',
					type: 'dropdown',
					label: 'Macro',
					default: self.getDefaultMacroChoice(),
					choices: self.getMacroChoices(),
					allowCustom: true,
					regex: macroIdRegex,
					tooltip: 'Pick a CrewLAN macro, or type a macro id to configure the button before the connection is up.',
					description: 'Macro ids can be typed, so buttons can be built before the connection is up.',
				},
			],
			callback: (feedback) => self.isMacroRunning(String(feedback.options.macroId ?? '')),
		},
		macro_style: {
			name: 'Macro Style',
			description:
				'Paints the button with the label and colours CrewLAN publishes for the selected macro, dimmed while it is not running.',
			type: 'advanced',
			options: [
				{
					id: 'macroId',
					type: 'dropdown',
					label: 'Macro',
					default: self.getDefaultMacroChoice(),
					choices: self.getMacroChoices(),
					allowCustom: true,
					regex: macroIdRegex,
					tooltip: 'Pick a CrewLAN macro, or type a macro id to configure the button before the connection is up.',
					description: 'Macro ids can be typed, so buttons can be built before the connection is up.',
				},
			],
			callback: (feedback) => {
				const macroId = String(feedback.options.macroId ?? '')
				const macro = self.getCrewLanState().macros.find((candidate) => candidate.id === macroId)

				if (macro === undefined) {
					return {}
				}

				// Only text and colours are overridden; size and the top bar stay under the user's control.
				return getCompanionMacroStyle(macro, macro.running)
			},
		},
		talk_live: {
			name: 'Microphone Live',
			description: 'True while CrewLAN reports the microphone as live on the device.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(244, 67, 54), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().controls?.shoutbox.talk.live === true,
		},
		input_muted: {
			name: 'Input Muted',
			description: 'True while the Input, the microphone, is muted. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(244, 67, 54), color: combineRgb(255, 255, 255) },
			options: [],
			callback: () => self.getCrewLanState().intercom?.inputMuted === true,
		},
		group_talk_available: {
			name: 'Group Talk Available',
			description:
				'True while the connection is ready, the participant is a member of the group and holds an audio connection. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [groupOption(self)],
			callback: (feedback) =>
				intercomKeysAvailable(self, feedback.controlId) && intercomGroup(self, feedback.options.groupId) !== undefined,
		},
		group_talk_active: {
			name: 'Group Talk Active',
			description:
				"True while the participant's talk key for the group is held by the selected key: push, latch, or either. Needs /api/v2.",
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [groupOption(self), talkKeyOption],
			callback: (feedback) => {
				const group = intercomGroup(self, feedback.options.groupId)

				return heldBy(group?.talkHeld === true, group?.talkKey ?? null, feedback.options.talkKey)
			},
		},
		group_muted: {
			name: 'Group Muted',
			description: 'True while the participant hears nothing of the group. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(244, 67, 54), color: combineRgb(255, 255, 255) },
			options: [groupOption(self)],
			callback: (feedback) => intercomGroup(self, feedback.options.groupId)?.muted === true,
		},
		call_ringing: {
			name: 'Direct: Ringing',
			description: 'True while somebody rings the participant for a direct call not yet answered. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(255, 152, 0), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => (self.getCrewLanState().intercom?.ringing ?? null) !== null,
		},
		call_calling: {
			name: 'Direct: Calling',
			description: "True while the participant's own direct call rings its partner, not yet answered. Needs /api/v2.",
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(255, 152, 0), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => (self.getCrewLanState().intercom?.calling ?? null) !== null,
		},
		call_active: {
			name: 'Direct: In a Call',
			description: 'True while the participant is in an active direct call, whoever called. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [],
			callback: () => (self.getCrewLanState().intercom?.call ?? null) !== null,
		},
		answer_available: {
			name: 'Direct: Answer Available',
			description:
				'True while the connection is ready, the participant holds an audio connection and somebody rings them for a direct call. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: (feedback) =>
				intercomKeysAvailable(self, feedback.controlId) && (self.getCrewLanState().intercom?.ringing ?? null) !== null,
		},
		call_talk_available: {
			name: 'Direct: Talk Available',
			description:
				'True while the connection is ready, the participant holds an audio connection and is in an active direct call. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [],
			callback: (feedback) =>
				intercomKeysAvailable(self, feedback.controlId) && (self.getCrewLanState().intercom?.call ?? null) !== null,
		},
		call_talk_active: {
			name: 'Direct: Talk Active',
			description:
				"True while the participant's talk key for the direct call is held by the selected key: push, latch, or either. Needs /api/v2.",
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(15, 207, 41), color: combineRgb(0, 0, 0) },
			options: [talkKeyOption],
			callback: (feedback) => {
				const intercom = self.getCrewLanState().intercom

				return heldBy(intercom?.callTalkHeld === true, intercom?.callTalkKey ?? null, feedback.options.talkKey)
			},
		},
		group_member: {
			name: 'Group Member',
			description: 'True while the connection is ready and the participant is a member of the group. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [groupOption(self)],
			callback: (feedback) =>
				isConnectionReady(self, feedback.controlId) && intercomGroup(self, feedback.options.groupId) !== undefined,
		},
		indicator_status_is: {
			name: 'Indicator Status Is',
			description: 'True while the status indicator stands at the selected status. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(41, 121, 255), color: combineRgb(255, 255, 255) },
			options: [indicatorOption(self), indicatorStatusOption(self)],
			callback: (feedback) => {
				const statusId = String(feedback.options.statusId ?? '')

				return statusId.length > 0 && indicatorOf(self, feedback.options.indicatorId)?.statusId === statusId
			},
		},
		indicator_ready: {
			name: 'Indicator Ready',
			description:
				'True while the connection is ready and CrewLAN lets it set the status indicator to the selected status. Needs /api/v2.',
			type: 'boolean',
			defaultStyle: { bgcolor: combineRgb(48, 167, 91), color: combineRgb(255, 255, 255) },
			options: [indicatorOption(self), indicatorStatusOption(self)],
			callback: (feedback) =>
				isConnectionReady(self, feedback.controlId) &&
				isOffered(self.getCrewLanState(), wireRequests.setIndicatorStatus) &&
				indicatorOf(self, feedback.options.indicatorId)?.statusIds.includes(String(feedback.options.statusId ?? '')) ===
					true,
		},
	})
}
