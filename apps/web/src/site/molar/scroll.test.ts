import assert from 'node:assert/strict';
import { test } from 'vitest';
import en from '../../messages/molar/en.json';
import fa from '../../messages/molar/fa.json';
import { makeClip, sample } from './motion';
import { chapter, opening, scrollFrame } from './scroll';

test('the tooth reaches the center before the cutaway opens', () => {
  for (const reduced of [false, true]) {
    const first = scrollFrame(0, reduced, en);
    assert.equal(first.arrive, 0);
    assert.equal(first.scan, 0);
    const centered = scrollFrame(0.65, reduced, en);
    assert.equal(centered.arrive, 1);
    assert.equal(centered.view.reveal, 0);
    assert.equal(centered.scan, 0);
    const healthy = scrollFrame(opening, reduced, en);
    assert.equal(healthy.view.reveal, 1);
    assert.equal(healthy.show, 1);
    for (let i = 0; i <= 150; i++) {
      const frame = scrollFrame(i / 100, reduced, en);
      if (frame.arrive < 1) assert.equal(frame.view.reveal, 0);
    }
  }
});

test('scroll treats each condition, restores it, then progresses seamlessly into the next stage', () => {
  for (const copy of [en, fa]) {
    for (const [index, stage] of copy.stages.entries()) {
      const start = opening + chapter * index;
      const at = (step: number, reduced = false) => scrollFrame(start + step, reduced, copy);
      const baseline = at(0);
      assert.equal(baseline.state, 'current');
      assert.equal(baseline.index, index);
      const original = baseline.view.transition!.pose;
      assert.deepEqual(original, { stage: index, severity: index, care: 0 });
      const repair = at(1.75);
      assert.equal(repair.state, 'treated');
      assert.equal(repair.view.transition!.pose.care, Number(index > 0));
      assert.equal(repair.view.transition!.pose.severity, index);
      if (index) {
        const frames = Array.from({ length: 110 }, (_, i) => at(0.61 + i / 100));
        assert.deepEqual([...new Set(frames.map((f) => f.caption))], stage.phases);
        const reset = at(2.08);
        assert.equal(reset.caption, copy.returning);
        assert.ok(Math.abs(reset.view.transition!.wipe - 0.5) < 1e-6);
        assert.deepEqual(reset.view.transition!.from, repair.view.transition!.pose);
        assert.equal(reset.view.transition!.pose.severity, index);
        assert.equal(reset.view.transition!.pose.care, 0);
      }
      const delay = at(2.58);
      assert.equal(delay.state, 'untreated');
      assert.equal(delay.view.transition!.wipe, 1);
      assert.ok(Math.abs(delay.view.transition!.pose.severity - index - 0.5) < 0.03);
      const end = at(2.99);
      assert.equal(end.view.transition!.pose.severity, index + 1);
      if (index < copy.stages.length - 1) {
        const next = at(chapter);
        assert.deepEqual(end.view.transition!.pose, next.view.transition!.pose);
        for (const key of ['yaw', 'pitch', 'lens', 'center'] as const)
          assert.equal(end.view[key], next.view[key]);
      }
      assert.equal(at(0.96, true).view.transition!.pose.care, Number(index > 0));
      assert.equal(at(2.1, true).view.transition!.pose.severity, index + 1);
      assert.equal(at(2.1, true).view.transition!.wipe, 1);
      assert.equal(at(2.1, true).view.lens, 1);
      assert.deepEqual(at(0), baseline);
    }
  }
});

test('all molar sequences use localized phases and finish on their exact resting model', () => {
  for (const copy of [en, fa]) {
    for (const [index, stage] of copy.stages.entries()) {
      assert.ok(stage.timing);
      for (const state of ['current', 'treated', 'untreated'] as const) {
        const clip = makeClip({ index, state, animate: true });
        const captions = new Set<string>();
        for (let step = 0; step <= 100; step++) {
          const {
            caption,
            transition: { pose },
          } = sample(clip, step / 100, copy);
          assert.ok(caption);
          captions.add(caption);
          assert.ok(pose.severity >= clip.start && pose.severity <= clip.end);
          if (state !== 'treated') assert.equal(pose.care, 0);
        }
        if (state === 'treated' && index) assert.deepEqual([...captions], stage.phases);
        if (state === 'untreated') assert.deepEqual([...captions], stage.changes);
        const end = sample(clip, 1, copy);
        const severity = index + Number(state === 'untreated');
        assert.deepEqual(end.transition.pose, {
          stage: severity,
          severity,
          care: Number(index > 0 && state === 'treated'),
        });
        assert.equal(end.zoom, 1);
        assert.equal(end.center, 0);
        assert.ok(!end.yaw && !end.pitch);
      }
    }
  }
});

test('switching branches restores the starting condition before any progression', () => {
  for (const care of [0.4, 1]) {
    const before = { stage: 5, severity: 5, care };
    const clip = makeClip({ index: 5, state: 'untreated', animate: true }, before);
    const halfway = sample(clip, clip.reset / 2 / clip.duration, en);
    assert.equal(halfway.transition.wipe, 0.5);
    assert.deepEqual(halfway.transition.from, before);
    assert.equal(halfway.caption, en.returning);
    const start = sample(clip, clip.reset / clip.duration, en).transition;
    assert.equal(start.wipe, 1);
    assert.equal(start.pose.severity, 5);
    assert.equal(start.pose.care, 0);
    const middle = sample(clip, 0.64, en).transition.pose;
    assert.ok(middle.severity > 5 && middle.severity < 6);
    assert.equal(middle.care, 0);
  }
});
