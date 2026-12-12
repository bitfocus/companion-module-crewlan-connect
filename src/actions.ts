import type {
	CompanionActionDefinitions,
	CompanionActionInfo,
	CompanionInputFieldDropdown,
} from '@companion-module/base'
import { wireRequests } from './api-v2.js'
import { macroIdRegex, statusIdRegex } from './config.js'
import type ModuleInstance from './main.js'
import {
	countdownSetRequest,
	presenterActs,
	presenterRequests,
	type PresenterActId,
	type PresenterActSpec,
	type PresenterOptions,
} from './presenter.js'

type MuteMode = 'toggle' | 'on' | 'off'
type LatchMode = 'toggle' | 'on' | 'off'

type CoreActionsSchema = {
	set_status: {
		options: {
			statusId: string
		}
	}
	listen_mute: {
		options: {
			mode: MuteMode
		}
	}
	talk_push_down: {
		options: Record<string, never>
	}
	talk_push_up: {
		options: Record<string, never>
	}
	talk_latch: {
		options: {
			mode: LatchMode
		}
	}
	dismiss_alerts: {
		options: Record<string, never>
	}
	refresh: {
		options: Record<string, never>
	}
	run_macro: {
		options: {
			macroId: string
			// Absent on a key placed before the option existed, which reads as unticked.
			stopWhileRunning?: boolean
		}
	}
	stop_macro: {
		options: {
			macroId: string
		}
	}
	input_mute: {
		options: {
			mode: MuteMode
		}
	}
	group_talk_push_down: {
		options: {
			groupId: string
		}
	}
	group_talk_push_up: {
		options: {
			groupId: string
		}
	}
	group_talk_latch: {
		options: {
			groupId: string
			mode: LatchMode
		}
	}
	group_mute: {
		options: {
			groupId: string
			mode: MuteMode
		}
	}
	call_answer: {
		options: Record<string, never>
	}
	call_talk_push_down: {
		options: Record<string, never>
	}
	call_talk_push_up: {
		options: Record<string, never>
	}
	call_talk_latch: {
		options: {
			mode: LatchMode
		}
	}
	call_hang_up: {
		options: Record<string, never>
	}
	set_indicator_status: {
		options: {
			indicatorId: string
			statusId: string
		}
	}
}

type PresenterActionsSchema = Record<PresenterActId, { options: PresenterOptions }> & {
	presenter_control: { options: { displayId: string } }
	presenter_countdown_toggle: { options: { displayId: string; layoutId: string; field: string } }
}

export type ActionsSchema = CoreActionsSchema & PresenterActionsSchema

/** The requests each Presenter action sends: its own, and the pair of a key that does either. */
const presenterActionRequests: Readonly<Record<keyof PresenterActionsSchema, readonly string[]>> = {
	...(Object.fromEntries(Object.entries(presenterActs).map(([id, spec]) => [id, [spec.wireId]])) as unknown as Record<
		PresenterActId,
		readonly string[]
	>),
	presenter_control: [presenterRequests.beginOperating, presenterRequests.endOperating],
	presenter_countdown_toggle: [presenterRequests.startCountdown, presenterRequests.stopCountdown],
}

/**
 * The `/api/v2` request each action sends. A button holding an action whose request the
 * connection's offer does not hold now reads not ready, so its readiness feedback greys it; the
 * action itself is refused before anything is sent. *Refresh* sends none. Over v1, which says no
 * offer, every button reads ready as before.
 */
export const actionRequests: Readonly<Record<keyof ActionsSchema, readonly string[]>> = {
	set_status: [wireRequests.setEntityStatus],
	listen_mute: [wireRequests.setControls],
	talk_push_down: [wireRequests.setControls],
	talk_push_up: [wireRequests.setControls],
	talk_latch: [wireRequests.setControls],
	dismiss_alerts: [wireRequests.acknowledgeAlerts],
	refresh: [],
	run_macro: [wireRequests.runMacro],
	stop_macro: [wireRequests.stopMacro],
	input_mute: [wireRequests.setControls],
	group_talk_push_down: [wireRequests.setControls],
	group_talk_push_up: [wireRequests.setControls],
	group_talk_latch: [wireRequests.setControls],
	group_mute: [wireRequests.setListening],
	call_answer: [wireRequests.setControls],
	call_talk_push_down: [wireRequests.setControls],
	call_talk_push_up: [wireRequests.setControls],
	call_talk_latch: [wireRequests.setControls],
	call_hang_up: [wireRequests.setControls],
	set_indicator_status: [wireRequests.setIndicatorStatus],
	...presenterActionRequests,
}

/** Regex string (Companion format) for a typed status indicator id: `ind-` and 32 hex digits. */
export const indicatorIdRegex = '/^ind-[0-9a-f]{32}$/'

/**
 * The indicator picker shared by the indicator action and feedbacks: the status indicators this
 * connection may set now. A typed id is accepted, so a button survives a list not yet loaded.
 */
export function indicatorOption(self: ModuleInstance): CompanionInputFieldDropdown<'indicatorId', string> {
	const choices = self.getCrewLanState().indicators.map((indicator) => ({ id: indicator.id, label: indicator.name }))

	return {
		id: 'indicatorId',
		type: 'dropdown',
		label: 'Status indicator',
		default: choices[0]?.id ?? '',
		choices: choices.length > 0 ? choices : [{ id: '', label: '— no status indicator this connection may set —' }],
		allowCustom: true,
		regex: indicatorIdRegex,
		tooltip: 'Pick a status indicator, or type its id to configure the button before the connection is up.',
		description: 'Indicator ids can be typed, so buttons can be built before the connection is up.',
	}
}

/**
 * The requests a placed action sends, as its options say: those `actionRequests` names, and the stop
 * as well for a *Run Macro* set to stop while it runs, so its key greys where the offer withholds it.
 */
export function placedRequests(
	actionId: keyof ActionsSchema,
	options: Readonly<Record<string, unknown>>,
): readonly string[] {
	if (actionId === 'run_macro' && options.stopWhileRunning === true) {
		return [...actionRequests.run_macro, wireRequests.stopMacro]
	}

	// A countdown set to a time of day runs it down to it.
	if (actionId === 'presenter_set_countdown' && options.mode === 'time') {
		return [presenterRequests.runCountdownTo]
	}

	return actionRequests[actionId]
}

/**
 * Tells the module which control holds which action, so a readiness feedback on that control knows
 * the requests its button sends. Companion reports every placed action this way when the module
 * starts and whenever a button is edited.
 */
function reportPlacement(
	self: ModuleInstance,
	definitions: CompanionActionDefinitions<ActionsSchema>,
): CompanionActionDefinitions<ActionsSchema> {
	for (const actionId of Object.keys(definitions) as (keyof ActionsSchema)[]) {
		const definition = definitions[actionId]

		if (definition) {
			// Only *Run Macro*'s requests follow an option; re-subscribing overwrites the entry it noted.
			definition.optionsToMonitorForSubscribe =
				actionId === 'run_macro' ? ['stopWhileRunning'] : actionId === 'presenter_set_countdown' ? ['mode'] : []
			definition.skipUnsubscribeOnOptionsChange = true
			definition.subscribe = (action: CompanionActionInfo) =>
				self.notePlacedAction(action.controlId, action.id, placedRequests(actionId, action.options))
			definition.unsubscribe = (action: CompanionActionInfo) => self.noteRemovedAction(action.controlId, action.id)
		}
	}

	return definitions
}

/** The macro picker of *Run Macro* and *Stop Macro*: the macros this connection may run. A typed id is accepted. */
function macroOption(self: ModuleInstance): CompanionInputFieldDropdown<'macroId', string> {
	return {
		id: 'macroId',
		type: 'dropdown',
		label: 'Macro',
		default: self.getDefaultMacroChoice(),
		choices: self.getMacroChoices(),
		allowCustom: true,
		regex: macroIdRegex,
		tooltip: 'Pick a CrewLAN macro, or type a macro id to configure the button before the connection is up.',
		description: 'Macro ids can be typed, so buttons can be built before the connection is up.',
	}
}

/** Regex string (Companion format) for a typed intercom group id: `everyone`, or `grp-` and 32 hex digits. */
export const groupIdRegex = '/^(everyone|grp-[0-9a-f]{32})$/'

/**
 * The group picker shared by the group actions and feedbacks: the groups the participant is a
 * member of, the Everyone group ("All") first. A typed id is accepted, so a button survives a list
 * not yet loaded.
 */
export function groupOption(self: ModuleInstance): CompanionInputFieldDropdown<'groupId', string> {
	const choices = (self.getCrewLanState().intercom?.groups ?? []).map((group) => ({ id: group.id, label: group.name }))

	return {
		id: 'groupId',
		type: 'dropdown',
		label: 'Group',
		default: choices[0]?.id ?? 'everyone',
		choices: choices.length > 0 ? choices : [{ id: 'everyone', label: 'All' }],
		allowCustom: true,
		regex: groupIdRegex,
		tooltip: 'Pick an intercom group, or type a group id to configure the button before the connection is up.',
		description: 'Group ids can be typed, so buttons can be built before the connection is up.',
	}
}

/** Regex string (Companion format) for a typed display id: `dsp-` and 32 hex digits. */
export const displayIdRegex = '/^dsp-[0-9a-f]{32}$/'

/** The display picker of the Presenter actions and feedbacks. A typed id is accepted, so a button survives a list not yet loaded. */
export function displayOption(self: ModuleInstance): CompanionInputFieldDropdown<'displayId', string> {
	const choices = (self.getCrewLanState().presenter?.displays ?? []).map((display) => ({
		id: display.id,
		label: display.name,
	}))

	return {
		id: 'displayId',
		type: 'dropdown',
		label: 'Display',
		default: choices[0]?.id ?? '',
		choices: choices.length > 0 ? choices : [{ id: '', label: '\u2014 no display this connection sees \u2014' }],
		allowCustom: true,
		regex: displayIdRegex,
		tooltip: 'Pick a Presenter display, or type its id to configure the button before the connection is up.',
		description: 'Display ids can be typed, so buttons can be built before the connection is up.',
	}
}

/**
 * The layout picker. Where an act writes a field, the first choice leaves the layout out, so the
 * Core takes the live layout if it has the field, else the next one; `black` is the choice of the
 * acts that show or choose a layout.
 */
export function layoutOption(self: ModuleInstance, black: boolean): CompanionInputFieldDropdown<'layoutId', string> {
	const layouts = (self.getCrewLanState().presenter?.layouts ?? []).map((layout) => ({
		id: layout.id,
		label: layout.name,
	}))
	const first = black ? { id: 'black', label: 'Black' } : { id: '', label: 'The live layout, else the next one' }

	return {
		id: 'layoutId',
		type: 'dropdown',
		label: 'Layout',
		default: first.id,
		choices: [first, ...layouts],
		allowCustom: true,
		tooltip: 'Pick a layout, or type its id.',
	}
}

/** The field picker of a kind: the fields of every layout that has one, each name once. A typed name is accepted. */
export function fieldOption(self: ModuleInstance, kind: string): CompanionInputFieldDropdown<'field', string> {
	const names = new Set<string>()

	for (const layout of self.getCrewLanState().presenter?.layouts ?? []) {
		for (const field of layout.fields ?? []) {
			if (kind === 'any' || field.kind === kind) {
				names.add(field.name)
			}
		}
	}

	const choices = [...names].map((name) => ({ id: name, label: name }))

	return {
		id: 'field',
		type: 'dropdown',
		label: 'Field',
		default: choices[0]?.id ?? '',
		choices: choices.length > 0 ? choices : [{ id: '', label: '\u2014 no field of this kind \u2014' }],
		allowCustom: true,
		tooltip: 'Pick a field of a layout, or type its name.',
	}
}

function imageOption(self: ModuleInstance): CompanionInputFieldDropdown<'fileId', string> {
	const images = (self.getCrewLanState().presenter?.images ?? []).map((image) => ({ id: image.id, label: image.name }))

	return {
		id: 'fileId',
		type: 'dropdown',
		label: 'Image',
		default: '',
		choices: [{ id: '', label: 'None' }, ...images],
		allowCustom: true,
		tooltip: "Pick an image of Presenter's images, or None.",
	}
}

/** The request a Presenter action sends for its options: the wire id and the whole body. */
export function presenterRequestOf(
	id: PresenterActId,
	options: PresenterOptions,
	now: number = Date.now(),
): { wireId: string; body: Record<string, unknown> } {
	const spec: PresenterActSpec = presenterActs[id]
	const displayId = String(options.displayId ?? '')
	const layoutId = String(options.layoutId ?? '')
	const field = String(options.field ?? '')
	const set = id === 'presenter_set_countdown' ? countdownSetRequest(options, now) : null
	const own = set?.body ?? spec.body?.(options, now) ?? {}
	const layout =
		spec.layout === undefined
			? layoutId.length > 0
				? { layoutId }
				: {}
			: { layoutId: layoutId === 'black' || layoutId === '' ? null : layoutId }

	return {
		wireId: set?.wireId ?? spec.wireId,
		body: {
			displayId,
			...(spec.layout === undefined && spec.fieldKind === undefined ? {} : layout),
			...(spec.fieldKind === undefined ? {} : { field }),
			...own,
		},
	}
}

function presenterActionDefinitions(self: ModuleInstance): Record<string, unknown> {
	const definitions: Record<string, unknown> = {}

	for (const id of Object.keys(presenterActs) as PresenterActId[]) {
		const spec: PresenterActSpec = presenterActs[id]

		definitions[id] = {
			name: spec.name,
			description: `${spec.description} Needs a Workspace serving /api/v2 that offers Presenter.`,
			options: [
				displayOption(self),
				...(spec.layout === undefined && spec.fieldKind === undefined
					? []
					: [layoutOption(self, spec.layout !== undefined)]),
				...(spec.fieldKind === undefined ? [] : [fieldOption(self, spec.fieldKind)]),
				...(id === 'presenter_show_image' ? [imageOption(self)] : []),
				...(spec.extra ?? []),
			],
			callback: async (event: { options: PresenterOptions }) => {
				await self.runCrewLanAction(spec.name, async () => {
					const { wireId, body } = presenterRequestOf(id, event.options)

					await self.presenterAct(wireId, body, spec.name)
				})
			},
		}
	}

	definitions.presenter_control = {
		name: 'Presenter: Control Display',
		description:
			'Takes control of a display where nobody holds it, releases it where you hold it, and where another holds it asks *Take from \u2026?* and takes over on a second press within 3 seconds. Needs a connection acting for a participant.',
		options: [displayOption(self)],
		callback: async (event: { options: { displayId?: string } }) => {
			await self.runCrewLanAction('Presenter: Control Display', async () => {
				await self.pressControl(String(event.options.displayId ?? ''))
			})
		},
	}
	definitions.presenter_countdown_toggle = {
		name: 'Presenter: Start/Stop Countdown',
		description: 'Stops a countdown while it runs and starts it otherwise.',
		options: [displayOption(self), layoutOption(self, false), fieldOption(self, 'countdown')],
		callback: async (event: { options: { displayId?: string; layoutId?: string; field?: string } }) => {
			await self.runCrewLanAction('Presenter: Start/Stop Countdown', async () => {
				await self.toggleCountdown(
					String(event.options.displayId ?? ''),
					String(event.options.layoutId ?? ''),
					String(event.options.field ?? ''),
				)
			})
		},
	}

	return definitions
}

function asMuteMode(value: unknown): MuteMode {
	return value === 'on' || value === 'off' || value === 'toggle' ? value : 'toggle'
}

function asLatchMode(value: unknown): LatchMode {
	return value === 'on' || value === 'off' || value === 'toggle' ? value : 'toggle'
}

export function UpdateActions(self: ModuleInstance): void {
	const definitions: CompanionActionDefinitions<CoreActionsSchema> = {
		set_status: {
			name: 'Set My Status',
			description: 'Sets the status of the entity this connection is bound to.',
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
			callback: async (event) => {
				await self.runCrewLanAction('Set My Status', async () => {
					await self.setCrewLanStatus(String(event.options.statusId ?? ''))
				})
			},
		},
		listen_mute: {
			name: 'Output Mute On/Off/Toggle',
			description: 'Mutes or unmutes the Output, everything the participant hears.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'Muted' },
						{ id: 'off', label: 'Unmuted' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Output Mute', async () => {
					await self.setListenMuteMode(asMuteMode(event.options.mode))
				})
			},
		},
		talk_push_down: {
			name: 'Global Talk Push Down',
			description: 'Opens Global Talk. Pair with "Global Talk Push Up" on the button release.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Global Talk Push Down', async () => {
					await self.setTalkState(true, 'push')
				})
			},
		},
		talk_push_up: {
			name: 'Global Talk Push Up',
			description: 'Closes Global Talk. Retried automatically; a final failure is logged as an error.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Global Talk Push Up', async () => {
					await self.setTalkState(false, 'push')
				})
			},
		},
		talk_latch: {
			name: 'Global Talk Latch Toggle/On/Off',
			description: 'Opens or closes Global Talk and keeps it in that state until changed again.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Global Talk Latch', async () => {
					await self.setTalkLatchMode(asLatchMode(event.options.mode))
				})
			},
		},
		dismiss_alerts: {
			name: 'Dismiss Alerts',
			description: 'Dismisses the alerts currently shown for this entity in CrewLAN.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Dismiss Alerts', async () => {
					await self.dismissAlerts()
				})
			},
		},
		run_macro: {
			name: 'Run Macro',
			description:
				'Starts a CrewLAN macro. With "Stop while it runs", a press while it runs stops the run instead; otherwise "Stop Macro" stops it.',
			options: [
				macroOption(self),
				{
					id: 'stopWhileRunning',
					type: 'checkbox',
					label: 'Stop while it runs',
					default: false,
					tooltip:
						'A press while the macro runs stops the run, whoever started it. Stopping needs a Workspace serving /api/v2.',
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				const macroId = String(event.options.macroId ?? '')

				if (event.options.stopWhileRunning === true && self.pressStopsMacro(macroId)) {
					await self.runCrewLanAction('Stop Macro', async () => {
						await self.stopCrewLanMacro(macroId)
					})
					return
				}

				await self.runCrewLanAction('Run Macro', async () => {
					await self.runCrewLanMacro(macroId)
				})
			},
		},
		stop_macro: {
			name: 'Stop Macro',
			description: 'Stops the run under way of a CrewLAN macro, whoever started it. Needs a Workspace serving /api/v2.',
			options: [macroOption(self)],
			callback: async (event) => {
				await self.runCrewLanAction('Stop Macro', async () => {
					await self.stopCrewLanMacro(String(event.options.macroId ?? ''))
				})
			},
		},
		input_mute: {
			name: 'Input Mute On/Off/Toggle',
			description: 'Mutes or unmutes the Input, the microphone. Needs a Workspace serving /api/v2.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'Muted' },
						{ id: 'off', label: 'Unmuted' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Input Mute', async () => {
					await self.setInputMuteMode(asMuteMode(event.options.mode))
				})
			},
		},
		group_talk_push_down: {
			name: 'Group Talk Push Down',
			description:
				'Talks to one intercom group. Pair with "Group Talk Push Up" on the button release. Needs a Workspace serving /api/v2.',
			options: [groupOption(self)],
			callback: async (event) => {
				await self.runCrewLanAction('Group Talk Push Down', async () => {
					await self.setGroupTalk(String(event.options.groupId ?? ''), true, 'push')
				})
			},
		},
		group_talk_push_up: {
			name: 'Group Talk Push Up',
			description: 'Stops talking to one intercom group. Letting go is never refused.',
			options: [groupOption(self)],
			callback: async (event) => {
				await self.runCrewLanAction('Group Talk Push Up', async () => {
					await self.setGroupTalk(String(event.options.groupId ?? ''), false, 'push')
				})
			},
		},
		group_talk_latch: {
			name: 'Group Talk Latch Toggle/On/Off',
			description:
				'Starts or stops talking to one intercom group and keeps it that way until changed again. Needs a Workspace serving /api/v2.',
			options: [
				groupOption(self),
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Group Talk Latch', async () => {
					await self.setGroupTalkLatchMode(String(event.options.groupId ?? ''), asLatchMode(event.options.mode))
				})
			},
		},
		group_mute: {
			name: 'Group Mute On/Off/Toggle',
			description:
				'Mutes or unmutes what the participant hears of one intercom group, keeping its level. Needs a Workspace serving /api/v2.',
			options: [
				groupOption(self),
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'Muted' },
						{ id: 'off', label: 'Unmuted' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Group Mute', async () => {
					await self.setGroupMuteMode(String(event.options.groupId ?? ''), asMuteMode(event.options.mode))
				})
			},
		},
		call_answer: {
			name: 'Direct: Answer',
			description:
				'Answers the direct call ringing you. Does nothing when nobody rings. Needs a Workspace serving /api/v2.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Answer', async () => {
					await self.answerCall()
				})
			},
		},
		call_talk_push_down: {
			name: 'Direct Talk Push Down',
			description:
				'Talks in the active direct call. Pair with "Direct Talk Push Up" on the button release. Needs a Workspace serving /api/v2.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Direct Talk Push Down', async () => {
					await self.setCallTalk(true, 'push')
				})
			},
		},
		call_talk_push_up: {
			name: 'Direct Talk Push Up',
			description: 'Stops talking in the direct call. Letting go is never refused.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Direct Talk Push Up', async () => {
					await self.setCallTalk(false, 'push')
				})
			},
		},
		call_talk_latch: {
			name: 'Direct Talk Latch Toggle/On/Off',
			description:
				'Starts or stops talking in the active direct call and keeps it that way until changed again. Needs a Workspace serving /api/v2.',
			options: [
				{
					id: 'mode',
					type: 'dropdown',
					label: 'Mode',
					default: 'toggle',
					choices: [
						{ id: 'toggle', label: 'Toggle' },
						{ id: 'on', label: 'On' },
						{ id: 'off', label: 'Off' },
					],
					disableAutoExpression: true,
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Direct Talk Latch', async () => {
					await self.setCallTalkLatchMode(asLatchMode(event.options.mode))
				})
			},
		},
		call_hang_up: {
			name: 'Direct: Hang up',
			description:
				'Hangs up the active direct call, or cancels your own call while it still rings. Does nothing when there is neither. Needs a Workspace serving /api/v2.',
			options: [],
			callback: async () => {
				await self.runCrewLanAction('Hang up', async () => {
					await self.hangUpCall()
				})
			},
		},
		set_indicator_status: {
			name: 'Set Indicator Status',
			description:
				'Sets a status indicator this connection may set to one of the statuses it may set it to, as CrewLAN says. Needs a Workspace serving /api/v2.',
			options: [
				indicatorOption(self),
				{
					id: 'statusId',
					type: 'dropdown',
					label: 'Status',
					default: self.getDefaultStatusChoice(),
					choices: self.getIndicatorStatusChoices(),
					allowCustom: true,
					regex: statusIdRegex,
					tooltip: 'Pick a CrewLAN status, or type a status id to configure the button before the connection is up.',
					description: 'Status ids can be typed, so buttons can be built before the connection is up.',
				},
			],
			callback: async (event) => {
				await self.runCrewLanAction('Set Indicator Status', async () => {
					await self.setIndicatorStatus(String(event.options.indicatorId ?? ''), String(event.options.statusId ?? ''))
				})
			},
		},
		refresh: {
			name: 'Refresh/Reconnect',
			description: 'Rebuilds the CrewLAN connection. Progress is shown by the connection status, not by the button.',
			options: [],
			callback: () => {
				// Deliberately not awaited: a full reconnect is seven requests and Companion abandons any
				// action that runs longer than 5 s.
				self.refreshCrewLan()
			},
		},
	}

	const all = {
		...definitions,
		...presenterActionDefinitions(self),
	} as unknown as CompanionActionDefinitions<ActionsSchema>

	self.setActionDefinitions(reportPlacement(self, all))
}
