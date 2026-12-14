import assert from 'node:assert/strict'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { integrationEventTypes } from '../src/api-v2.js'
import ModuleInstance from '../src/main.js'
import { presenterRequests as wire } from '../src/presenter.js'

/** The module's Presenter keys against a fake Workspace that serves `/api/v2` with Presenter's requests. */

const displayId = `dsp-${'a'.repeat(32)}`
const layoutA = `lay-${'1'.repeat(32)}`
const layoutB = `lay-${'2'.repeat(32)}`
const since = '2026-12-09T19:02:00.000Z'

interface Fake {
	port: number
	requests: Array<{ path: string; body: Record<string, unknown> | null }>
	display: Record<string, unknown>
	offer: string[]
	/** The snapshot's `entity`. */
	entity: Record<string, unknown>
	/** The snapshot carries no `displays` and `layouts`, as an older Core's. */
	oldSnapshot: boolean
	/** What the next `beginOperating` is refused with. */
	refuseBegin: { holder: { entityId: string; since: string } | null } | null
	/** The snapshot's participants. */
	participants: object[]
	event(wireId: string, payload: object): void
	close(): Promise<void>
}

const all = Object.values(wire)
const layouts = [
	{
		id: layoutA,
		name: 'Welcome',
		fields: [
			{ name: 'Title', kind: 'text' },
			{ name: 'Timer', kind: 'countdown' },
			{ name: 'Logo', kind: 'switch' },
			{
				name: 'Alerts',
				kind: 'notes',
				styles: [{ id: 'st-1', name: 'Red' }],
				presets: [{ text: 'Time!', style: 'st-1' }],
			},
			{ name: 'Picture', kind: 'image' },
		],
	},
	{ id: layoutB, name: 'Break', fields: [] },
]

async function startFake(): Promise<Fake> {
	let stream: http.ServerResponse | null = null
	const fake: Fake = {
		port: 0,
		requests: [],
		display: {
			id: displayId,
			name: 'Stage',
			layouts: [layoutA, layoutB],
			shown: layoutA,
			preview: { layoutId: layoutB },
			operator: null,
			fields: { Timer: { seconds: 300, endsAt: null }, Logo: { on: true }, Picture: { fileId: 'fil-1' } },
		},
		offer: all,
		entity: { id: 'ent-1', kind: 'identity', displayIdentity: 'Desk' },
		oldSnapshot: false,
		refuseBegin: null,
		participants: [
			{ id: 'ent-1', displayIdentity: 'Desk' },
			{ id: 'ent-ben', displayIdentity: 'Ben' },
			{ id: 'ent-cara', displayIdentity: 'Cara' },
		],
		event: (wireId, payload) =>
			stream?.write(
				`data: ${JSON.stringify({ id: 'evt', wireId, occurredAt: new Date().toISOString(), payload })}\n\n`,
			),
		close: async () => {
			stream?.end()
			await new Promise<void>((resolve) => server.close(() => resolve()))
		},
	}
	const listed = (): Record<string, unknown> => {
		const { fields: _fields, ...rest } = fake.display

		return rest
	}
	const server = http.createServer((request, response) => {
		let text = ''
		request.on('data', (chunk: Buffer) => (text += chunk.toString()))
		request.on('end', () => {
			const path = request.url ?? ''
			const body = text.length > 0 ? (JSON.parse(text) as Record<string, unknown>) : null
			const json = (code: number, answer: unknown): void => {
				response.writeHead(code, { 'content-type': 'application/json' })
				response.end(JSON.stringify(answer))
			}
			const wireId = path.replace('/api/v2/requests/', '')

			fake.requests.push({ path, body })

			if (path.startsWith('/api/v2/events')) {
				response.writeHead(200, { 'content-type': 'text/event-stream' })
				response.write(': open\n\n')
				stream = response
				return
			}

			if (path === '/api/v2') {
				json(200, {
					data: {
						api: 'v2',
						limits: {},
						requests: fake.offer.map((id) => ({ wireId: id })),
						indicators: [],
						events: [],
					},
				})
				return
			}

			if (path === '/api/v2/snapshot') {
				json(200, {
					data: {
						workspace: { id: 'wsp-1', name: 'Show' },
						entity: fake.entity,
						participants: fake.participants,
						statuses: { statuses: [], entities: [] },
						macros: [],
						...(fake.oldSnapshot ? {} : { displays: [listed()], layouts }),
					},
				})
				return
			}

			if (!fake.offer.includes(wireId)) {
				json(403, { error: 'request_not_offered', message: 'not offered' })
				return
			}

			switch (wireId) {
				case wire.listDisplays:
					json(200, { data: { displays: [listed()], limits: {} } })
					return
				case wire.listLayouts:
					json(200, { data: { layouts, groups: [] } })
					return
				case wire.getDisplay:
					json(200, { data: { display: fake.display } })
					return
				case wire.listFolder:
					json(200, {
						data:
							body?.folder === undefined
								? { folders: [{ folderId: 'fld-1', name: 'Logos' }], files: [{ fileId: 'fil-1', name: 'Sponsor' }] }
								: { folders: [], files: [{ fileId: 'fil-2', name: 'Deep logo' }] },
					})
					return
				case wire.beginOperating:
					if (fake.refuseBegin !== null) {
						const { holder } = fake.refuseBegin

						fake.refuseBegin = null
						fake.display.operator = holder
						json(409, { error: 'display_operated', message: 'the display is operated', ...(holder ?? {}) })
						return
					}

					fake.display.operator = { entityId: 'ent-1', since: new Date().toISOString() }
					json(200, { data: { display: fake.display } })
					return
				case wire.endOperating:
					fake.display.operator = null
					json(200, { data: { display: fake.display } })
					return
				case wire.stepPreview:
				case wire.stepLayout:
					// A step is answered with whether it moved, beside the display.
					fake.display.preview = { layoutId: layoutA }
					json(200, { data: { display: fake.display, moved: true } })
					return
				default:
					json(200, { data: { display: fake.display } })
			}
		})
	})

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
	fake.port = (server.address() as AddressInfo).port
	return fake
}

interface Host {
	instance: ModuleInstance
	variables: Record<string, unknown>
	presets: string[]
	presetNames: string[]
	actions: Record<string, { name: string; callback: (event: { options: Record<string, unknown> }) => Promise<void> }>
	status: string | null
	logs: string[]
}

function createHost(): Host {
	const host: Host = {
		instance: null as unknown as ModuleInstance,
		variables: {},
		presets: [],
		presetNames: [],
		actions: {},
		status: null,
		logs: [],
	}
	const context = {
		id: 'test',
		label: 'test',
		_isInstanceContext: true,
		saveConfig: () => undefined,
		setActionDefinitions: (actions: Host['actions']) => {
			host.actions = actions
		},
		setFeedbackDefinitions: () => undefined,
		setPresetDefinitions: (_structure: unknown, presets: Record<string, { name: string }>) => {
			host.presets = Object.keys(presets)
			host.presetNames = Object.values(presets).map((preset) => preset.name)
		},
		setVariableDefinitions: () => undefined,
		setVariableValues: (values: Record<string, unknown>) => Object.assign(host.variables, values),
		getVariableValue: (key: string) => host.variables[key],
		checkAllFeedbacks: () => undefined,
		checkFeedbacks: () => undefined,
		checkFeedbacksById: () => undefined,
		subscribeActions: () => undefined,
		unsubscribeActions: () => undefined,
		unsubscribeFeedbacks: () => undefined,
		recordAction: () => undefined,
		oscSend: () => undefined,
		updateStatus: (code: string) => {
			host.status = code
		},
	}

	;(globalThis as { COMPANION_LOGGER?: unknown }).COMPANION_LOGGER = (
		_prefix: string,
		level: string,
		message: string,
	) => host.logs.push(`${level}: ${message}`)
	host.instance = new ModuleInstance(context)
	return host
}

async function waitFor(condition: () => boolean, what: string): Promise<void> {
	const deadline = Date.now() + 10000

	while (Date.now() < deadline) {
		if (condition()) {
			return
		}

		await sleep(10)
	}

	assert.fail(`timed out waiting for ${what}`)
}

async function connect(
	setup: (fake: Fake) => void = () => undefined,
): Promise<{ fake: Fake; host: Host; stop: () => Promise<void> }> {
	const fake = await startFake()

	setup(fake)

	const host = createHost()

	await host.instance.init({ baseUrl: `http://127.0.0.1:${String(fake.port)}`, pollIntervalMs: 1000 }, true, {
		entityToken: 'con_test',
	})
	await waitFor(() => host.status === 'ok', 'the connection')
	await waitFor(() => fake.requests.some((request) => request.path.startsWith('/api/v2/events')), 'the event stream')

	return {
		fake,
		host,
		stop: async () => {
			await host.instance.destroy()
			await fake.close()
		},
	}
}

const sent = (fake: Fake, wireId: string): Array<Record<string, unknown> | null> =>
	fake.requests.filter((request) => request.path === `/api/v2/requests/${wireId}`).map((request) => request.body)

const press = async (host: Host, actionId: string, options: Record<string, unknown>): Promise<void> => {
	await host.actions[actionId]?.callback({ options })
}

describe('Presenter keys against a Workspace serving /api/v2', () => {
	it('reads the displays with their fields, the layouts and every image of the presenter space, and lays out the keys', async () => {
		const { fake, host, stop } = await connect()

		try {
			const state = host.instance.getCrewLanState().presenter

			assert.deepEqual(
				state?.displays.map((display) => display.name),
				['Stage'],
			)
			assert.deepEqual(state?.displays[0]?.fields?.Logo, { on: true })
			assert.deepEqual(
				state?.layouts.map((layout) => layout.name),
				['Welcome', 'Break'],
			)
			// One listFolder per folder: the root, then the folder it lists; each image once, wherever it sits.
			assert.deepEqual(state?.images, [
				{ id: 'fil-1', name: 'Sponsor' },
				{ id: 'fil-2', name: 'Deep logo' },
			])
			assert.deepEqual(sent(fake, wire.listFolder), [{ space: 'presenter' }, { space: 'presenter', folder: 'fld-1' }])
			assert.equal(host.variables[`display_${'a'.repeat(32)}_live`], 'Welcome')
			assert.equal(host.variables[`display_${'a'.repeat(32)}_preview`], 'Break')
			assert.equal(host.variables[`display_${'a'.repeat(32)}_control`], 'Free')
			assert.equal(host.variables[`display_${'a'.repeat(32)}_countdown_Timer`], '05:00')

			for (const key of ['previous', 'next', 'show', 'black', 'live', 'control']) {
				assert.ok(host.presets.includes(`presenter_${displayId}_${key}`), key)
			}

			assert.ok(host.presets.includes(`presenter_${displayId}_layout_${layoutA}`))
			assert.ok(host.presets.some((id) => id.endsWith('_note_0')))
			assert.ok(host.presets.some((id) => id.endsWith('_image_fil-2')))
			assert.ok(host.presets.some((id) => id.endsWith('_startstop')))
			assert.ok(host.presets.some((id) => id.endsWith('_toggle')))
			// A prepared notice is listed by its field, as an image is: two notices fields stay apart.
			assert.ok(host.presetNames.includes('Stage, Welcome: Alerts: Time!'), host.presetNames.join('\n'))
			// The wire says note, what a person reads says notice: the module has nothing of the app Notes.
			assert.deepEqual(
				[...host.presetNames, ...Object.values(host.actions).map((action) => action.name)].filter((name) =>
					/\bnotes?\b/i.test(name),
				),
				[],
			)
			assert.equal(host.actions.presenter_show_note?.name, 'Presenter: Show Notice')
		} finally {
			await stop()
		}
	})

	it('asks for every Presenter event but an edit, and the files events', async () => {
		const { fake, stop } = await connect()

		try {
			const url = fake.requests.find((request) => request.path.startsWith('/api/v2/events'))?.path ?? ''

			for (const type of [
				'presenter.event.fieldChanged',
				'presenter.event.operatorChanged',
				'presenter.event.layoutRemoved',
				'files.event.fileStored',
				'files.event.entryDeleted',
			]) {
				assert.ok(url.includes(type), type)
			}

			assert.ok(!url.includes('editStarted') && !url.includes('editEnded'))
			assert.ok(integrationEventTypes.includes('presenter.event.displayCreated'))
		} finally {
			await stop()
		}
	})

	it('takes control of a free display, releases it, and asks before it takes one over', async () => {
		const { fake, host, stop } = await connect()

		try {
			const key = `display_${'a'.repeat(32)}_control`

			await press(host, 'presenter_control', { displayId })
			assert.deepEqual(sent(fake, wire.beginOperating), [{ displayId }])
			assert.equal(host.variables[key], 'You')
			await press(host, 'presenter_control', { displayId })
			assert.deepEqual(sent(fake, wire.endOperating), [{ displayId }])
			assert.equal(host.variables[key], 'Free')

			// Ben holds it: a first press asks, and sends nothing.
			fake.display.operator = { entityId: 'ent-ben', since }
			fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
			await waitFor(() => host.variables[key] === 'Ben', 'Ben to hold the display')
			await press(host, 'presenter_control', { displayId })
			assert.equal(host.variables[key], 'Take from Ben?')
			assert.equal(sent(fake, wire.beginOperating).length, 1)
			// A second press names the hold it saw.
			await press(host, 'presenter_control', { displayId })
			assert.deepEqual(sent(fake, wire.beginOperating).at(-1), { displayId, takeOver: { entityId: 'ent-ben', since } })
			assert.equal(host.variables[key], 'You')
		} finally {
			await stop()
		}
	})

	it('names an operator who joined after the snapshot by reading it again, once, and asks to take from them', async () => {
		const { fake, host, stop } = await connect()

		try {
			const snapshots = () => fake.requests.filter((request) => request.path === '/api/v2/snapshot').length
			const key = `display_${'a'.repeat(32)}_control`
			const operator = `display_${'a'.repeat(32)}_operator`
			const before = snapshots()

			fake.participants = [...fake.participants, { id: 'ent-dana', displayIdentity: 'Dana' }]
			fake.display.operator = { entityId: 'ent-dana', since }
			fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
			await waitFor(() => host.variables[key] === 'Dana', 'the new operator to be named')
			assert.equal(host.variables[operator], 'Dana')
			await press(host, 'presenter_control', { displayId })
			assert.equal(host.variables[key], 'Take from Dana?')
			assert.equal(snapshots(), before + 1)
		} finally {
			await stop()
		}
	})

	it('names a new holder who joined after the snapshot when they refuse a take-over', async () => {
		const { fake, host, stop } = await connect()

		try {
			const key = `display_${'a'.repeat(32)}_control`

			fake.display.operator = { entityId: 'ent-ben', since }
			fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
			await waitFor(() => host.variables[key] === 'Ben', 'Ben to hold the display')
			await press(host, 'presenter_control', { displayId })
			fake.participants = [...fake.participants, { id: 'ent-dana', displayIdentity: 'Dana' }]
			fake.refuseBegin = { holder: { entityId: 'ent-dana', since: '2026-12-09T19:05:00.000Z' } }
			await press(host, 'presenter_control', { displayId })
			await waitFor(() => host.variables[key] === 'Take from Dana?', 'the question to name the new holder')
		} finally {
			await stop()
		}
	})

	it('asks once for an operator CrewLAN does not name, and shows Another', async () => {
		const { fake, host, stop } = await connect()

		try {
			const snapshots = () => fake.requests.filter((request) => request.path === '/api/v2/snapshot').length
			const key = `display_${'a'.repeat(32)}_control`
			const before = snapshots()
			const told = async () => {
				const reads = sent(fake, wire.getDisplay).length
				fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
				await waitFor(() => sent(fake, wire.getDisplay).length > reads, 'the display to be read again')
			}

			fake.display.operator = { entityId: 'ent-gone', since }
			await told()
			await waitFor(() => host.variables[key] === 'Another', 'the unnamed operator')
			await waitFor(() => snapshots() === before + 1, 'the names to be read again')
			await told()
			await told()
			await sleep(200)
			assert.equal(snapshots(), before + 1)
			assert.equal(host.variables[key], 'Another')
		} finally {
			await stop()
		}
	})

	it('lets the question lapse after three seconds without a second press', async () => {
		const { fake, host, stop } = await connect()

		try {
			const key = `display_${'a'.repeat(32)}_control`

			fake.display.operator = { entityId: 'ent-ben', since }
			fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
			await waitFor(() => host.variables[key] === 'Ben', 'Ben to hold the display')
			await press(host, 'presenter_control', { displayId })
			assert.equal(host.variables[key], 'Take from Ben?')
			await waitFor(() => host.variables[key] === 'Ben', 'the question to lapse')
			// The next press asks again rather than taking over.
			await press(host, 'presenter_control', { displayId })
			assert.equal(sent(fake, wire.beginOperating).length, 0)
		} finally {
			await stop()
		}
	})

	it('reads the display again after a refused take-over and asks anew of the new holder', async () => {
		const { fake, host, stop } = await connect()

		try {
			const key = `display_${'a'.repeat(32)}_control`

			fake.display.operator = { entityId: 'ent-ben', since }
			fake.event('presenter.event.operatorChanged', { displayId, operator: fake.display.operator })
			await waitFor(() => host.variables[key] === 'Ben', 'Ben to hold the display')
			await press(host, 'presenter_control', { displayId })
			// Cara takes it over meanwhile: the Core refuses the take-over naming Ben's hold.
			fake.refuseBegin = { holder: { entityId: 'ent-cara', since: '2026-12-09T19:05:00.000Z' } }
			await press(host, 'presenter_control', { displayId })
			assert.equal(host.variables[key], 'Take from Cara?')
			assert.ok(sent(fake, wire.getDisplay).length >= 2, 'the display is read again')
			await press(host, 'presenter_control', { displayId })
			assert.deepEqual(sent(fake, wire.beginOperating).at(-1), {
				displayId,
				takeOver: { entityId: 'ent-cara', since: '2026-12-09T19:05:00.000Z' },
			})
			assert.equal(host.variables[key], 'You')
		} finally {
			await stop()
		}
	})

	it('dims the keys of a person who does not control the display, and not those of a connection with nobody behind it', async () => {
		const person = await connect()
		const free = await connect((fake) => {
			fake.entity = { id: 'workspace', kind: 'workspace', displayIdentity: 'Show' }
		})

		try {
			// The control key is made for the person's connection only.
			assert.ok(person.host.presets.includes(`presenter_${displayId}_control`))
			assert.ok(!free.host.presets.includes(`presenter_${displayId}_control`))
			assert.ok(free.host.presets.includes(`presenter_${displayId}_show`), 'its other keys stay')

			// A key of a free connection sends as it is, and the Core answers.
			await press(free.host, 'presenter_show_layout', { displayId, layoutId: layoutB })
			assert.deepEqual(sent(free.fake, wire.showLayout), [{ displayId, layoutId: layoutB }])

			// A press of the control key on a free connection sends nothing.
			await press(free.host, 'presenter_control', { displayId })
			assert.equal(sent(free.fake, wire.beginOperating).length, 0)
			assert.ok(free.host.logs.some((line) => line.includes('acts for nobody')))
		} finally {
			await person.stop()
			await free.stop()
		}
	})

	it('offers no control key to a connection acting for a status indicator', async () => {
		const { host, stop } = await connect((fake) => {
			fake.entity = { id: 'ind-1', kind: 'indicator', displayIdentity: 'Light' }
		})

		try {
			assert.ok(!host.presets.includes(`presenter_${displayId}_control`))
		} finally {
			await stop()
		}
	})

	it('makes each key only where the offer holds its request, and none where it offers no Presenter', async () => {
		const part = await connect((fake) => {
			fake.offer = all.filter((id) => id !== wire.stepPreview && id !== wire.toggleSwitch)
		})
		const none = await connect((fake) => {
			fake.offer = all.filter((id) => id !== wire.listDisplays)
		})

		try {
			assert.ok(!part.host.presets.includes(`presenter_${displayId}_previous`))
			assert.ok(!part.host.presets.includes(`presenter_${displayId}_next`))
			assert.ok(part.host.presets.includes(`presenter_${displayId}_show`))
			assert.ok(!part.host.presets.some((id) => id.endsWith('_toggle')))
			assert.equal(none.host.instance.getCrewLanState().presenter, null)
			assert.deepEqual(
				none.host.presets.filter((id) => id.startsWith('presenter_')),
				[],
			)
		} finally {
			await part.stop()
			await none.stop()
		}
	})

	it('connects to an older Core whose snapshot carries no displays or layouts', async () => {
		const { fake, host, stop } = await connect((candidate) => {
			candidate.oldSnapshot = true
		})

		try {
			// Its offer holds the reads, so they are asked for; the connection is up either way.
			assert.equal(host.status, 'ok')
			assert.equal(host.instance.getCrewLanState().presenter?.displays.length, 1)
			assert.ok(sent(fake, wire.listDisplays).length > 0)
		} finally {
			await stop()
		}
	})

	it('reads one display again on its events, and the images on a files event of the presenter space only', async () => {
		const { fake, host, stop } = await connect()

		try {
			const reads = (): number => sent(fake, wire.getDisplay).length
			const before = reads()

			fake.display.fields = { Timer: { seconds: 120, endsAt: null } }
			fake.event('presenter.event.fieldChanged', { displayId, fields: ['Timer'], act: 'setCountdown' })
			await waitFor(
				() => host.variables[`display_${'a'.repeat(32)}_countdown_Timer`] === '02:00',
				'the countdown to follow',
			)
			assert.ok(reads() > before)

			const walks = (): number => sent(fake, wire.listFolder).length

			fake.event('files.event.entryDeleted', { id: 'x', place: { space: 'shared', owner: null, folder: null } })
			await sleep(100)
			assert.equal(walks(), 2, 'a place of another space reads nothing')
			fake.event('files.event.folderCreated', {
				folderId: 'fld-2',
				place: { space: 'presenter', owner: null, folder: null },
			})
			await waitFor(() => walks() === 4, 'the walk again')
		} finally {
			await stop()
		}
	})

	it('takes the display from the answers as the Core writes them: {display} and, for a step, {display, moved}', async () => {
		const { host, stop } = await connect()

		try {
			const preview = (): unknown => host.instance.getCrewLanState().presenter?.displays[0]?.preview

			assert.deepEqual(preview(), { layoutId: layoutB })
			await press(host, 'presenter_step_preview', { displayId, by: -1 })
			assert.deepEqual(preview(), { layoutId: layoutA })
			await press(host, 'presenter_control', { displayId })
			assert.equal(host.instance.getCrewLanState().presenter?.displays[0]?.operator?.entityId, 'ent-1')
		} finally {
			await stop()
		}
	})

	it('sends the actions as the requests item 205 offers, a countdown set to a time of day as runCountdownTo', async () => {
		const { fake, host, stop } = await connect()

		try {
			await press(host, 'presenter_show_layout', { displayId, layoutId: 'black' })
			assert.deepEqual(sent(fake, wire.showLayout), [{ displayId, layoutId: null }])
			await press(host, 'presenter_show_image', { displayId, layoutId: layoutA, field: 'Picture', fileId: '' })
			assert.deepEqual(sent(fake, wire.showImage), [{ displayId, layoutId: layoutA, field: 'Picture', fileId: null }])
			await press(host, 'presenter_show_text', { displayId, layoutId: '', field: 'Title', text: 'Hello' })
			assert.deepEqual(sent(fake, wire.showText), [{ displayId, field: 'Title', text: 'Hello' }])
			await press(host, 'presenter_step_preview', { displayId, by: -1 })
			assert.deepEqual(sent(fake, wire.stepPreview), [{ displayId, by: -1 }])
			await press(host, 'presenter_set_countdown', {
				displayId,
				layoutId: layoutA,
				field: 'Timer',
				mode: 'duration',
				minutes: 2,
				secondsPart: 30,
			})
			assert.deepEqual(sent(fake, wire.setCountdown), [{ displayId, layoutId: layoutA, field: 'Timer', seconds: 150 }])
			await press(host, 'presenter_set_countdown', {
				displayId,
				layoutId: layoutA,
				field: 'Timer',
				mode: 'time',
				time: '23:59',
			})
			assert.equal(sent(fake, wire.runCountdownTo).length, 1)
			assert.match(String(sent(fake, wire.runCountdownTo)[0]?.at), /^\d{4}-\d\d-\d\dT/u)
			await press(host, 'presenter_toggle_switch', { displayId, layoutId: layoutA, field: 'Logo' })
			assert.deepEqual(sent(fake, wire.toggleSwitch), [{ displayId, layoutId: layoutA, field: 'Logo' }])
			// A bad option is refused here, and nothing is sent.
			await press(host, 'presenter_set_countdown', {
				displayId,
				layoutId: layoutA,
				field: 'Timer',
				mode: 'time',
				time: 'noon',
			})
			assert.equal(sent(fake, wire.runCountdownTo).length, 1)
			// The Start/Stop key starts a standing countdown and stops a running one.
			await press(host, 'presenter_countdown_toggle', { displayId, layoutId: layoutA, field: 'Timer' })
			assert.equal(sent(fake, wire.startCountdown).length, 1)
			fake.display.fields = { Timer: { seconds: 300, endsAt: new Date(Date.now() + 60_000).toISOString() } }
			fake.event('presenter.event.fieldChanged', { displayId, fields: ['Timer'], act: 'startCountdown' })
			await waitFor(
				() => String(host.variables[`display_${'a'.repeat(32)}_countdown_Timer`]).startsWith('01:'),
				'the countdown to run',
			)
			await press(host, 'presenter_countdown_toggle', { displayId, layoutId: layoutA, field: 'Timer' })
			assert.equal(sent(fake, wire.stopCountdown).length, 1)
		} finally {
			await stop()
		}
	})
})
