import type {
	CompanionButtonStyleProps,
	CompanionPresetDefinitions,
	CompanionPresetSection,
	CompanionSimplePresetDefinition,
} from '@companion-module/base'
import { wireRequests } from './api-v2.js'
import { isOffered } from './feedbacks.js'
import { actsForPerson, displayVariable, countdownVariable, presenterRequests, variableSafe } from './presenter.js'
import type { PresenterDisplay, PresenterField, PresenterLayout } from './types.js'
import type ModuleInstance from './main.js'
import type { ModuleSchema } from './main.js'
import { getCompanionMacroButtonStyle, getCompanionStatusButtonStyle, getOfflineButtonStyle } from './button-style.js'

type Preset = CompanionSimplePresetDefinition<ModuleSchema>
type PresetFeedback = Preset['feedbacks'][number]

const presetFontSize = 14
const talkActiveColor = 0x0fcf29
const talkInactiveColor = 0x3a7542
const listenUnmutedColor = 0x6b3535
const listenMutedColor = 0xcf2929
const callIdleColor = 0x4a4a4a
const callRingingColor = 0xff9800
const callActiveColor = 0x0fcf29

function keyStyle(text: string, color: number, bgcolor: number): CompanionButtonStyleProps {
	return { text, size: presetFontSize, color, bgcolor, show_topbar: false }
}

/**
 * One preset in the module's grey look. Companion paints a button's feedback styles in order, a
 * later one over an earlier one: the base style is the offline style, the first feedback paints the
 * ordinary style while `ready` holds, the state feedbacks follow, and last come `ready` and each of
 * `alsoReady` inverted with the offline colours, so a key that is not ready stays grey whatever its
 * state feedbacks say. A disabled connection's feedback values are cleared and read false before
 * the inversion, so its buttons show the offline base alone.
 */
function greyedPreset(input: {
	name: string
	style: CompanionButtonStyleProps
	ready: PresetFeedback
	alsoReady?: PresetFeedback[]
	states: PresetFeedback[]
	steps: Preset['steps']
}): Preset {
	const offline = getOfflineButtonStyle(input.style.text)
	// Every readiness feedback is boolean, which the schema's union cannot see through a spread.
	const notReady = [input.ready, ...(input.alsoReady ?? [])].map(
		(feedback) =>
			({
				...feedback,
				isInverted: true,
				style: { color: offline.color, bgcolor: offline.bgcolor },
			}) as PresetFeedback,
	)

	return {
		type: 'simple',
		name: input.name,
		style: offline,
		// Companion's preset list shows the preview, so a user picks a key by its ordinary look.
		previewStyle: input.style,
		steps: input.steps,
		feedbacks: [input.ready, ...input.states, ...notReady],
	}
}

function connectionReady(style: CompanionButtonStyleProps): PresetFeedback {
	return { feedbackId: 'connection_ready', options: {}, style }
}

// v1's talk availability says nothing of the owner's presence, so the Global Talk keys grey on both.
const globalTalkAlsoReady: PresetFeedback[] = [{ feedbackId: 'connection_ready', options: {}, style: {} }]

const presenterTextColor = 0xffffff
const presenterIdleColor = 0x2e3a4a
const presenterNextColor = 0x2979ff
const presenterLiveColor = 0xcf2929
const presenterOnColor = 0x30a75b

type PresenterSection = Array<{ id: string; type: 'simple'; name: string; presets: string[] }>

/**
 * Presenter's keys, a section for each display. Every preset is made only where the offer holds
 * the requests its key sends (`offers`, per request), so a Core that offers Presenter in part, an
 * older one, or Basic shows what it may and nothing of the rest. A key that operates carries
 * `display_operable`, which dims it while the participant the connection acts for does not control
 * the display; the control key does not, and a connection with no participant behind it gets no
 * control key at all.
 */
function presenterSections(
	self: ModuleInstance,
	presets: CompanionPresetDefinitions<ModuleSchema>,
): CompanionPresetSection<ModuleSchema>[] {
	const state = self.getCrewLanState()
	const presenter = state.presenter
	const requests = state.requests

	if (presenter === null || requests === null) {
		return []
	}

	const offers = (...wires: string[]): boolean => wires.every((wire) => requests.includes(wire))
	const sections: CompanionPresetSection<ModuleSchema>[] = []

	for (const display of presenter.displays) {
		const displayOptions = { displayId: display.id }
		const variable = (suffix: string): string => `$(crewlan:${displayVariable(display.id, suffix)})`
		const idBase = `presenter_${display.id}`
		const operating = (
			id: string,
			name: string,
			style: CompanionButtonStyleProps,
			states: PresenterFeedbackList,
			steps: Preset['steps'],
			wires: string[],
		): string | null => {
			if (!offers(...wires)) {
				return null
			}

			presets[id] = greyedPreset({
				name,
				style,
				ready: connectionReady(style),
				alsoReady: [{ feedbackId: 'display_operable', options: displayOptions, style: {} }],
				states,
				steps,
			})

			return id
		}
		const act = (actionId: string, options: Record<string, unknown>): Preset['steps'] =>
			[{ down: [{ actionId, options: { ...displayOptions, ...options } }], up: [] }] as Preset['steps']
		const definitions: PresenterSection = []
		const present = (id: string, name: string, ids: (string | null)[]): void => {
			const kept = ids.filter((entry): entry is string => entry !== null)

			if (kept.length > 0) {
				definitions.push({ id: `${idBase}-${id}`, type: 'simple' as const, name, presets: kept })
			}
		}
		const idle = (text: string) => keyStyle(text, presenterTextColor, presenterIdleColor)

		present('next', 'Next layout and Show', [
			operating(
				`${idBase}_previous`,
				`${display.name}: Previous`,
				idle(`\u25c0 Previous\n${variable('preview')}`),
				[],
				act('presenter_step_preview', { by: -1 }),
				[presenterRequests.stepPreview],
			),
			operating(
				`${idBase}_next`,
				`${display.name}: Next`,
				idle(`Next \u25b6\n${variable('preview')}`),
				[],
				act('presenter_step_preview', { by: 1 }),
				[presenterRequests.stepPreview],
			),
			operating(
				`${idBase}_show`,
				`${display.name}: Show`,
				idle('Show'),
				[
					{
						feedbackId: 'display_preview_differs',
						options: displayOptions,
						style: { bgcolor: presenterNextColor, color: presenterTextColor },
					},
				],
				act('presenter_show_preview', {}),
				[presenterRequests.showPreview],
			),
			operating(
				`${idBase}_black`,
				`${display.name}: Black`,
				idle('Black'),
				[],
				act('presenter_show_layout', { layoutId: 'black' }),
				[presenterRequests.showLayout],
			),
		])

		if (offers(presenterRequests.showLayout)) {
			const liveStyle = keyStyle(`Live\n${variable('live')}`, presenterTextColor, presenterLiveColor)

			presets[`${idBase}_live`] = greyedPreset({
				name: `${display.name}: Live layout`,
				style: liveStyle,
				ready: connectionReady(liveStyle),
				states: [],
				steps: [{ down: [], up: [] }],
			})
			present('live', 'Live layout', [`${idBase}_live`])
		}

		present(
			'layouts',
			'Layouts',
			display.layouts.map((layoutId) => {
				const layout = presenter.layouts.find((candidate) => candidate.id === layoutId)

				return layout === undefined
					? null
					: operating(
							`${idBase}_layout_${layout.id}`,
							`${display.name}: ${layout.name}`,
							idle(layout.name),
							[
								{
									feedbackId: 'display_preview',
									options: { ...displayOptions, layoutId: layout.id },
									style: { bgcolor: presenterNextColor, color: presenterTextColor },
								},
								{
									feedbackId: 'display_live',
									options: { ...displayOptions, layoutId: layout.id },
									style: { bgcolor: presenterLiveColor, color: presenterTextColor },
								},
							],
							act('presenter_preview_layout', { layoutId: layout.id }),
							[presenterRequests.previewLayout],
						)
			}),
		)

		if (actsForPerson(state) && offers(presenterRequests.beginOperating, presenterRequests.endOperating)) {
			const controlStyle = idle(variable('control'))

			presets[`${idBase}_control`] = greyedPreset({
				name: `${display.name}: Control`,
				style: controlStyle,
				ready: connectionReady(controlStyle),
				states: [
					{
						feedbackId: 'display_controlled_by_me',
						options: displayOptions,
						style: { bgcolor: presenterOnColor, color: presenterTextColor },
					},
					{
						feedbackId: 'display_take_over_asked',
						options: displayOptions,
						style: { bgcolor: 0xff9800, color: 0x000000 },
					},
				],
				steps: act('presenter_control', {}),
			})
			present('control', 'Control', [`${idBase}_control`])
		}

		for (const layoutId of display.layouts) {
			const layout = presenter.layouts.find((candidate) => candidate.id === layoutId)

			if (layout !== undefined) {
				const ids = (layout.fields ?? []).flatMap((field, index) =>
					fieldPresets(presenter.images, idBase, display, layout, field, index, operating, act),
				)

				present(`fields-${layout.id}`, `${layout.name}: controls`, ids)
			}
		}

		if (definitions.length > 0) {
			sections.push({ id: `presenter-${display.id}`, name: `Presenter: ${display.name}`, definitions })
		}
	}

	return sections
}

type PresenterFeedbackList = PresetFeedback[]

/** The keys of one field of a layout, by its kind, as `companion/HELP.md` *Presenter* lists them; a text's prepared lines left to the actions. */
function fieldPresets(
	images: readonly { id: string; name: string }[],
	idBase: string,
	display: PresenterDisplay,
	layout: PresenterLayout,
	field: PresenterField,
	index: number,
	operating: (
		id: string,
		name: string,
		style: CompanionButtonStyleProps,
		states: PresenterFeedbackList,
		steps: Preset['steps'],
		wires: string[],
	) => string | null,
	act: (actionId: string, options: Record<string, unknown>) => Preset['steps'],
): (string | null)[] {
	const base = `${idBase}_${layout.id}_${String(index)}_${variableSafe(field.name)}`
	const own = { layoutId: layout.id, field: field.name }
	const idle = (text: string) => keyStyle(text, presenterTextColor, presenterIdleColor)
	const lit = (feedbackId: 'display_switch_on' | 'display_countdown_running' | 'display_image_shown', extra = {}) =>
		({
			feedbackId,
			options: { displayId: display.id, field: field.name, ...extra },
			style: { bgcolor: presenterOnColor, color: presenterTextColor },
		}) as PresetFeedback
	const name = (text: string) => `${display.name}, ${layout.name}: ${text}`

	switch (field.kind) {
		case 'text':
			return [
				operating(
					`${base}_show`,
					name(`Show ${field.name}`),
					idle(`Show\n${field.name}`),
					[],
					act('presenter_show_text', { ...own, text: '' }),
					[presenterRequests.showText],
				),
				operating(
					`${base}_clear`,
					name(`Clear ${field.name}`),
					idle(`Clear\n${field.name}`),
					[],
					act('presenter_clear_text', own),
					[presenterRequests.clearText],
				),
			]
		case 'countdown': {
			const left = `$(crewlan:${countdownVariable(display.id, field.name)})`

			return [
				operating(
					`${base}_startstop`,
					name(`Start/Stop ${field.name}`),
					idle(`${field.name}\n${left}`),
					[lit('display_countdown_running')],
					act('presenter_countdown_toggle', own),
					[presenterRequests.startCountdown, presenterRequests.stopCountdown],
				),
				operating(
					`${base}_minus`,
					name(`${field.name} \u22121 min`),
					idle(`\u22121 min\n${field.name}`),
					[],
					act('presenter_adjust_countdown', { ...own, seconds: -60 }),
					[presenterRequests.adjustCountdown],
				),
				operating(
					`${base}_plus`,
					name(`${field.name} +1 min`),
					idle(`+1 min\n${field.name}`),
					[],
					act('presenter_adjust_countdown', { ...own, seconds: 60 }),
					[presenterRequests.adjustCountdown],
				),
				operating(
					`${base}_set`,
					name(`Set ${field.name}`),
					idle(`Set\n${field.name}`),
					[],
					act('presenter_set_countdown', { ...own, mode: 'duration', minutes: 5, secondsPart: 0, time: '12:00' }),
					[presenterRequests.setCountdown],
				),
				operating(
					`${base}_reset`,
					name(`Reset ${field.name}`),
					idle(`Reset\n${field.name}`),
					[],
					act('presenter_reset_field', own),
					[presenterRequests.resetField],
				),
			]
		}
		case 'switch':
			return [
				operating(
					`${base}_toggle`,
					name(field.name),
					idle(field.name),
					[lit('display_switch_on')],
					act('presenter_toggle_switch', own),
					[presenterRequests.toggleSwitch],
				),
			]
		case 'notes':
			return [
				...(field.presets ?? []).map((preset, number) =>
					operating(
						`${base}_note_${String(number)}`,
						name(`${field.name}: ${preset.text}`),
						idle(preset.text),
						[],
						act('presenter_show_note', { ...own, text: preset.text, style: preset.style, seconds: 0, replace: false }),
						[presenterRequests.showNote],
					),
				),
				operating(
					`${base}_clearall`,
					name(`Clear all ${field.name}`),
					idle(`Clear all\n${field.name}`),
					[],
					act('presenter_clear_notes', own),
					[presenterRequests.clearNotes],
				),
			]
		case 'image':
			return [
				operating(
					`${base}_none`,
					name(`${field.name}: None`),
					idle(`None\n${field.name}`),
					[lit('display_image_shown', { fileId: '' })],
					act('presenter_show_image', { ...own, fileId: '' }),
					[presenterRequests.showImage],
				),
				...images.map((image) =>
					operating(
						`${base}_image_${image.id}`,
						name(`${field.name}: ${image.name}`),
						idle(image.name),
						[lit('display_image_shown', { fileId: image.id })],
						act('presenter_show_image', { ...own, fileId: image.id }),
						[presenterRequests.showImage],
					),
				),
			]
		default:
			return []
	}
}

/**
 * The presets offered are those whose actions' requests the connection's offer holds now (over v1,
 * which says no offer, all of them): a connection acting for a status indicator is offered its
 * indicator's keys alone. A key placed before its request was withdrawn greys by its readiness
 * feedback.
 */
export function UpdatePresets(self: ModuleInstance): void {
	const state = self.getCrewLanState()
	const settableStatuses = isOffered(state, wireRequests.setEntityStatus) ? self.getSettableStatuses() : []
	const presets: CompanionPresetDefinitions<ModuleSchema> = {}
	// The "status_"/"macro_"/"runstop_"/"stop_"/"group_"/"indicator_" prefixes keep the generated ids apart from each
	// other and from the fixed ids below, whatever CrewLAN names a status, a macro, a group or an indicator.
	const statusPresetIds: string[] = []
	const macroPresetIds: string[] = []
	const macroRunStopPresetIds: string[] = []
	const macroStopPresetIds: string[] = []
	const indicatorDefinitions: { id: string; type: 'simple'; name: string; presets: string[] }[] = []

	for (const status of settableStatuses) {
		const inactiveStyle = getCompanionStatusButtonStyle(status, false)
		const activeStyle = getCompanionStatusButtonStyle(status, true)
		const presetId = `status_${status.id}`

		statusPresetIds.push(presetId)
		presets[presetId] = greyedPreset({
			name: `Status: ${inactiveStyle.text}`,
			style: inactiveStyle,
			ready: connectionReady(inactiveStyle),
			states: [{ feedbackId: 'status_is', options: { statusId: status.id }, style: activeStyle }],
			steps: [{ down: [{ actionId: 'set_status', options: { statusId: status.id } }], up: [] }],
		})
	}

	for (const indicator of state.indicators) {
		const presetIds: string[] = []

		for (const statusId of indicator.statusIds) {
			const status = state.statuses.find((candidate) => candidate.id === statusId)

			// A status the catalogue does not hold yet has no look; the next snapshot brings it.
			if (status === undefined) {
				continue
			}

			const inactive = getCompanionStatusButtonStyle(status, false)
			const text = `${indicator.name}\n${inactive.text}`
			const inactiveStyle = { ...inactive, text }
			const activeStyle = { ...getCompanionStatusButtonStyle(status, true), text }
			const options = { indicatorId: indicator.id, statusId }
			const presetId = `indicator_${indicator.id}_${statusId}`

			presetIds.push(presetId)
			presets[presetId] = greyedPreset({
				name: `${indicator.name}: ${inactive.text}`,
				style: inactiveStyle,
				ready: { feedbackId: 'indicator_ready', options, style: inactiveStyle },
				states: [{ feedbackId: 'indicator_status_is', options, style: activeStyle }],
				steps: [{ down: [{ actionId: 'set_indicator_status', options }], up: [] }],
			})
		}

		if (presetIds.length > 0) {
			indicatorDefinitions.push({
				id: `indicator-${indicator.id}`,
				type: 'simple',
				name: indicator.name,
				presets: presetIds,
			})
		}
	}

	// The Public API v1 has no stop.
	const stopOffered = state.api === 'v2' && isOffered(state, wireRequests.stopMacro)

	for (const macro of isOffered(state, wireRequests.runMacro) ? self.getRunnableMacros() : []) {
		const idleStyle = getCompanionMacroButtonStyle(macro, false)
		const runningStyle = getCompanionMacroButtonStyle(macro, true)
		const presetId = `macro_${macro.id}`

		macroPresetIds.push(presetId)
		presets[presetId] = greyedPreset({
			name: `Macro: ${macro.label}`,
			style: idleStyle,
			ready: connectionReady(idleStyle),
			states: [{ feedbackId: 'macro_running', options: { macroId: macro.id }, style: runningStyle }],
			steps: [{ down: [{ actionId: 'run_macro', options: { macroId: macro.id } }], up: [] }],
		})

		if (stopOffered) {
			// Lit while the macro runs, which is when there is a run to stop.
			const text = `Stop\n${macro.label}`
			const runStopId = `runstop_${macro.id}`

			// The Client's macro tile: the macro's own key at rest, and Stop while it runs, a press stopping it.
			macroRunStopPresetIds.push(runStopId)
			presets[runStopId] = greyedPreset({
				name: `Macro: ${macro.label} (run/stop)`,
				style: idleStyle,
				ready: connectionReady(idleStyle),
				states: [{ feedbackId: 'macro_running', options: { macroId: macro.id }, style: { ...runningStyle, text } }],
				steps: [{ down: [{ actionId: 'run_macro', options: { macroId: macro.id, stopWhileRunning: true } }], up: [] }],
			})

			const stopId = `stop_${macro.id}`

			macroStopPresetIds.push(stopId)
			presets[stopId] = greyedPreset({
				name: `Macro: ${macro.label} (stop)`,
				style: { ...idleStyle, text },
				ready: connectionReady({ ...idleStyle, text }),
				states: [{ feedbackId: 'macro_running', options: { macroId: macro.id }, style: { ...runningStyle, text } }],
				steps: [{ down: [{ actionId: 'stop_macro', options: { macroId: macro.id } }], up: [] }],
			})
		}
	}

	// The fixed ids keep their 1.x names: a placed button does not refer to its preset.
	const controlsOffered = isOffered(state, wireRequests.setControls)
	const intercomPresetIds: string[] = []
	if (controlsOffered) {
		const talkPushStyle = keyStyle('Global Talk\nPush', 0xffffff, talkInactiveColor)
		presets.talk_push = greyedPreset({
			name: 'Global Talk (push)',
			style: talkPushStyle,
			ready: { feedbackId: 'talk_available', options: {}, style: talkPushStyle },
			alsoReady: globalTalkAlsoReady,
			states: [
				{
					feedbackId: 'talk_push_active',
					options: {},
					style: keyStyle('Global Talk\nPush', 0x000000, talkActiveColor),
				},
			],
			steps: [
				{
					down: [{ actionId: 'talk_push_down', options: {} }],
					up: [{ actionId: 'talk_push_up', options: {} }],
				},
			],
		})

		const talkLatchStyle = keyStyle('Global Talk\nLatch', 0xffffff, talkInactiveColor)
		presets.talk_latch_toggle = greyedPreset({
			name: 'Global Talk (latch)',
			style: talkLatchStyle,
			ready: { feedbackId: 'talk_available', options: {}, style: talkLatchStyle },
			alsoReady: globalTalkAlsoReady,
			states: [
				{
					feedbackId: 'talk_latch_active',
					options: {},
					style: keyStyle('Global Talk\nLatch', 0x000000, talkActiveColor),
				},
			],
			steps: [{ down: [{ actionId: 'talk_latch', options: { mode: 'toggle' } }], up: [] }],
		})

		const outputStyle = keyStyle('Output\nMute', 0xffffff, listenUnmutedColor)
		presets.listen_mute_toggle = greyedPreset({
			name: 'Output Mute',
			style: outputStyle,
			ready: connectionReady(outputStyle),
			states: [
				{ feedbackId: 'listen_muted', options: {}, style: keyStyle('Output\nMute', 0xffffff, listenMutedColor) },
			],
			steps: [{ down: [{ actionId: 'listen_mute', options: { mode: 'toggle' } }], up: [] }],
		})
		intercomPresetIds.push('talk_push', 'talk_latch_toggle', 'listen_mute_toggle')
	}

	const groupDefinitions: { id: string; type: 'simple'; name: string; presets: string[] }[] = []
	// Over v1 (or before the first read) the section holds v1's one Talk and Mute alone; over v2 the
	// rest needs the controls read and written.
	const intercom = state.api === 'v2' && controlsOffered ? state.intercom : null
	const listeningOffered = isOffered(state, wireRequests.setListening)

	if (intercom !== null) {
		const inputStyle = keyStyle('Input\nMute', 0xffffff, listenUnmutedColor)
		presets.input_mute_toggle = greyedPreset({
			name: 'Input Mute',
			style: inputStyle,
			ready: connectionReady(inputStyle),
			states: [{ feedbackId: 'input_muted', options: {}, style: keyStyle('Input\nMute', 0xffffff, listenMutedColor) }],
			steps: [{ down: [{ actionId: 'input_mute', options: { mode: 'toggle' } }], up: [] }],
		})
		intercomPresetIds.push('input_mute_toggle')

		// The groups arrive the Everyone group ("All") first; a group left or removed is simply absent
		// here, so its presets go with the next rebuild.
		for (const group of intercom.groups) {
			const groupId = group.id
			const pushId = `group_${groupId}_talk_push`
			const latchId = `group_${groupId}_talk_latch`
			const muteId = `group_${groupId}_mute`
			const available: PresetFeedback = {
				feedbackId: 'group_talk_available',
				options: { groupId },
				style: keyStyle(`${group.name}\nTalk Push`, 0xffffff, talkInactiveColor),
			}

			presets[pushId] = greyedPreset({
				name: `${group.name}: Talk (push)`,
				style: keyStyle(`${group.name}\nTalk Push`, 0xffffff, talkInactiveColor),
				ready: available,
				states: [
					{
						feedbackId: 'group_talk_active',
						options: { groupId, talkKey: 'push' },
						style: keyStyle(`${group.name}\nTalk Push`, 0x000000, talkActiveColor),
					},
				],
				steps: [
					{
						down: [{ actionId: 'group_talk_push_down', options: { groupId } }],
						up: [{ actionId: 'group_talk_push_up', options: { groupId } }],
					},
				],
			})

			presets[latchId] = greyedPreset({
				name: `${group.name}: Talk (latch)`,
				style: keyStyle(`${group.name}\nTalk Latch`, 0xffffff, talkInactiveColor),
				ready: { ...available, style: keyStyle(`${group.name}\nTalk Latch`, 0xffffff, talkInactiveColor) },
				states: [
					{
						feedbackId: 'group_talk_active',
						options: { groupId, talkKey: 'latch' },
						style: keyStyle(`${group.name}\nTalk Latch`, 0x000000, talkActiveColor),
					},
				],
				steps: [{ down: [{ actionId: 'group_talk_latch', options: { groupId, mode: 'toggle' } }], up: [] }],
			})

			if (listeningOffered) {
				const muteStyle = keyStyle(`${group.name}\nMute`, 0xffffff, listenUnmutedColor)
				presets[muteId] = greyedPreset({
					name: `${group.name}: Mute`,
					style: muteStyle,
					// A group left or removed greys its Mute too, as its Talk keys.
					ready: { feedbackId: 'group_member', options: { groupId }, style: muteStyle },
					states: [
						{
							feedbackId: 'group_muted',
							options: { groupId },
							style: keyStyle(`${group.name}\nMute`, 0xffffff, listenMutedColor),
						},
					],
					steps: [{ down: [{ actionId: 'group_mute', options: { groupId, mode: 'toggle' } }], up: [] }],
				})
			}

			groupDefinitions.push({
				id: `intercom-group-${groupId}`,
				type: 'simple',
				name: group.name,
				presets: listeningOffered ? [pushId, latchId, muteId] : [pushId, latchId],
			})
		}

		// The caller's name comes through a variable, so the key names whoever rings at that moment.
		const answerText = `Answer\n$(${self.label}:intercom_ringing_caller)`
		const answerStyle = keyStyle(answerText, 0xffffff, callIdleColor)
		presets.call_answer = greyedPreset({
			name: 'Direct: Answer',
			style: answerStyle,
			ready: { feedbackId: 'answer_available', options: {}, style: answerStyle },
			states: [{ feedbackId: 'call_ringing', options: {}, style: keyStyle(answerText, 0x000000, callRingingColor) }],
			steps: [{ down: [{ actionId: 'call_answer', options: {} }], up: [] }],
		})

		const callTalkPushText = `Talk Push\n$(${self.label}:intercom_call_partner)`
		const callTalkPushStyle = keyStyle(callTalkPushText, 0xffffff, talkInactiveColor)
		presets.call_talk_push = greyedPreset({
			name: 'Direct: Talk (push)',
			style: callTalkPushStyle,
			ready: { feedbackId: 'call_talk_available', options: {}, style: callTalkPushStyle },
			states: [
				{
					feedbackId: 'call_talk_active',
					options: { talkKey: 'push' },
					style: keyStyle(callTalkPushText, 0x000000, talkActiveColor),
				},
			],
			steps: [
				{
					down: [{ actionId: 'call_talk_push_down', options: {} }],
					up: [{ actionId: 'call_talk_push_up', options: {} }],
				},
			],
		})

		const callTalkLatchText = `Talk Latch\n$(${self.label}:intercom_call_partner)`
		const callTalkLatchStyle = keyStyle(callTalkLatchText, 0xffffff, talkInactiveColor)
		presets.call_talk_latch = greyedPreset({
			name: 'Direct: Talk (latch)',
			style: callTalkLatchStyle,
			ready: { feedbackId: 'call_talk_available', options: {}, style: callTalkLatchStyle },
			states: [
				{
					feedbackId: 'call_talk_active',
					options: { talkKey: 'latch' },
					style: keyStyle(callTalkLatchText, 0x000000, talkActiveColor),
				},
			],
			steps: [{ down: [{ actionId: 'call_talk_latch', options: { mode: 'toggle' } }], up: [] }],
		})

		// Lit while there is something to hang up: the active call, or the participant's own call ringing.
		const hangUpText = `Hang up\n$(${self.label}:intercom_call_partner)`
		const hangUpStyle = keyStyle(hangUpText, 0xffffff, callIdleColor)
		presets.call_hang_up = greyedPreset({
			name: 'Direct: Hang up',
			style: hangUpStyle,
			ready: connectionReady(hangUpStyle),
			states: [
				{ feedbackId: 'call_calling', options: {}, style: keyStyle(hangUpText, 0x000000, callRingingColor) },
				{ feedbackId: 'call_active', options: {}, style: keyStyle(hangUpText, 0x000000, callActiveColor) },
			],
			steps: [{ down: [{ actionId: 'call_hang_up', options: {} }], up: [] }],
		})
	}

	const alertsOffered = isOffered(state, wireRequests.acknowledgeAlerts)
	const dismissStyle = keyStyle('Dismiss\nAlerts', 0x000000, 0xffffff)

	if (alertsOffered) {
		presets.dismiss_alerts = greyedPreset({
			name: 'Dismiss Alerts',
			style: dismissStyle,
			ready: connectionReady(dismissStyle),
			states: [],
			steps: [{ down: [{ actionId: 'dismiss_alerts', options: {} }], up: [] }],
		})
	}

	const structure: CompanionPresetSection<ModuleSchema>[] = [
		...(statusPresetIds.length > 0
			? [
					{
						id: 'status',
						name: 'Status',
						definitions: [
							{
								id: 'status-buttons',
								type: 'simple' as const,
								name: 'Status Buttons',
								presets: statusPresetIds,
							},
						],
					},
				]
			: []),
		...(indicatorDefinitions.length > 0
			? [{ id: 'indicators', name: 'Status Indicators', definitions: indicatorDefinitions }]
			: []),
		...(macroPresetIds.length > 0
			? [
					{
						id: 'macros',
						name: 'Macros',
						definitions: [
							{
								id: 'macro-buttons',
								type: 'simple' as const,
								name: 'Macro Buttons',
								presets: macroPresetIds,
							},
							...(macroRunStopPresetIds.length > 0
								? [
										{
											id: 'macro-run-stop-buttons',
											type: 'simple' as const,
											name: 'Macro Run/Stop Buttons',
											presets: macroRunStopPresetIds,
										},
									]
								: []),
							...(macroStopPresetIds.length > 0
								? [
										{
											id: 'macro-stop-buttons',
											type: 'simple' as const,
											name: 'Macro Stop Buttons',
											presets: macroStopPresetIds,
										},
									]
								: []),
						],
					},
				]
			: []),
		...(controlsOffered
			? [
					{
						id: 'intercom',
						name: 'Intercom',
						definitions: [
							{
								id: 'intercom-controls',
								type: 'simple' as const,
								name: intercom === null ? 'Global Talk and Output' : 'Global Talk, Output and Input',
								presets: intercomPresetIds,
							},
							...groupDefinitions,
							...(intercom === null
								? []
								: [
										{
											id: 'intercom-direct',
											type: 'simple' as const,
											name: 'Direct',
											presets: ['call_answer', 'call_talk_push', 'call_talk_latch', 'call_hang_up'],
										},
									]),
						],
					},
				]
			: []),
		...(alertsOffered
			? [
					{
						id: 'alerts',
						name: 'Alerts',
						definitions: [
							{
								id: 'alert-actions',
								type: 'simple' as const,
								name: 'Alert Actions',
								presets: ['dismiss_alerts'],
							},
						],
					},
				]
			: []),
	]

	structure.push(...presenterSections(self, presets))
	self.setPresetDefinitions(structure, presets)
}
