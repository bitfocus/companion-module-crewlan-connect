import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { isIntegrationSnapshot } from '../src/guards.js'
import {
	controlText,
	countdownAt,
	displayVariable,
	formatLeft,
	holderOf,
	lacksControl,
	nextTimeOfDay,
	previewDiffers,
	previewLayoutId,
} from '../src/presenter.js'
import type { PresenterDisplay } from '../src/types.js'

const display = (input: Partial<PresenterDisplay> = {}): PresenterDisplay => ({
	id: `dsp-${'b'.repeat(32)}`,
	name: 'Stage',
	layouts: [],
	shown: 'lay-1',
	preview: null,
	operator: null,
	...input,
})

describe('Presenter reading', () => {
	it('tells who holds a display and dims only a person who does not', () => {
		const ben = display({ operator: { entityId: 'ent-ben', since: 'x' } })

		assert.equal(holderOf(display(), 'ent-1'), 'free')
		assert.equal(holderOf(ben, 'ent-ben'), 'me')
		assert.equal(holderOf(ben, 'ent-1'), 'other')
		assert.equal(lacksControl({ targetKind: 'identity', entityId: 'ent-1' }, ben), true)
		assert.equal(lacksControl({ targetKind: 'identity', entityId: 'ent-ben' }, ben), false)
		// A free connection (the Workspace) and a status indicator's act for nobody.
		assert.equal(lacksControl({ targetKind: 'workspace', entityId: 'workspace' }, ben), false)
		assert.equal(lacksControl({ targetKind: 'indicator', entityId: 'ind-1' }, ben), false)
	})

	it('words the control key', () => {
		const ben = display({ operator: { entityId: 'ent-ben', since: 'x' } })
		const names = { 'ent-ben': 'Ben' }

		assert.equal(controlText(display(), 'ent-1', names, null), 'Free')
		assert.equal(controlText(ben, 'ent-ben', names, null), 'You')
		assert.equal(controlText(ben, 'ent-1', names, null), 'Ben')
		assert.equal(controlText(ben, 'ent-1', names, ben.operator), 'Take from Ben?')
	})

	it('follows the live layout while the preview does, and lights Show while they differ', () => {
		assert.equal(previewLayoutId(display()), 'lay-1')
		assert.equal(previewDiffers(display()), false)
		assert.equal(previewLayoutId(display({ preview: { layoutId: null } })), null)
		assert.equal(previewDiffers(display({ preview: { layoutId: null } })), true)
		assert.equal(previewDiffers(display({ preview: { layoutId: 'lay-1' } })), false)
	})

	it('counts a countdown from endsAt, rounded up, and shows mm:ss', () => {
		const now = Date.parse('2026-12-09T20:00:00.000Z')
		const running = display({ fields: { T: { seconds: 300, endsAt: '2026-12-09T20:01:30.500Z' } } })

		assert.deepEqual(countdownAt(running, 'T', now), { running: true, left: 91 })
		assert.deepEqual(countdownAt(running, 'T', now + 120_000), { running: false, left: 0 })
		assert.deepEqual(countdownAt(display({ fields: { T: { seconds: 300, endsAt: null } } }), 'T', now), {
			running: false,
			left: 300,
		})
		assert.deepEqual(countdownAt(display(), 'T', now), { running: false, left: null })
		assert.equal(formatLeft(91), '01:31')
		assert.equal(formatLeft(3725), '01:02:05')
		assert.equal(formatLeft(null), '')
	})

	it('reads a time of day as its next occurrence and refuses what is none', () => {
		const now = new Date(2026, 11, 9, 12, 0, 0).getTime()

		assert.equal(new Date(nextTimeOfDay('13:30', now) ?? '').getHours(), 13)
		assert.equal(new Date(nextTimeOfDay('11:00', now) ?? '').getDate(), 10)
		assert.equal(nextTimeOfDay('noon', now), null)
		assert.equal(nextTimeOfDay('25:00', now), null)
	})

	it('names a display variable by its identifier without the dsp- prefix', () => {
		assert.equal(displayVariable(`dsp-${'b'.repeat(32)}`, 'live'), `display_${'b'.repeat(32)}_live`)
	})
})

describe('the snapshot guard', () => {
	const snapshot = {
		workspace: { id: 'w', name: 'Show' },
		entity: { id: 'ent-1', displayIdentity: 'Desk' },
		participants: [],
		statuses: { statuses: [], entities: [] },
		macros: [],
	}

	it('takes displays and layouts as optional, so an older Core connects', () => {
		assert.equal(isIntegrationSnapshot(snapshot), true)
		assert.equal(isIntegrationSnapshot({ ...snapshot, displays: [], layouts: [] }), true)
	})

	it('refuses a display or layout that is none', () => {
		assert.equal(isIntegrationSnapshot({ ...snapshot, displays: [{ id: 3 }] }), false)
		assert.equal(isIntegrationSnapshot({ ...snapshot, layouts: [{ name: 'x' }] }), false)
	})
})
