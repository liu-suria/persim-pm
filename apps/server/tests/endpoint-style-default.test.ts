import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ENDPOINT_KINDS, tokenFamilyForKind } from '@persim/shared';
import { defaultStylePreset } from '../src/modules/templates/endpoint-style-kits.js';

// Owner decision 2026-12-04: H5 is a phone, so it starts from the consumer kit like the prototype frame,
// UI library and validation already treat it. Tablets and desktops start from the admin kit.
it('new endpoints start from the style kit of their device form', () => {
  assert.deepEqual(Object.fromEntries(ENDPOINT_KINDS.map(kind => [kind, defaultStylePreset(kind)])), {
    mobile: 'mobile_consumer', desktop: 'enterprise_admin', miniprogram: 'mobile_consumer', h5: 'mobile_consumer', tablet: 'enterprise_admin',
    // The device form of these four is an open owner question (backlog); their styles are built from
    // the desktop token family, so they keep the admin kit until then.
    car_hmi: 'enterprise_admin', pos: 'enterprise_admin', dashboard: 'enterprise_admin', iot_screen: 'enterprise_admin',
  });
});

it('the starting kit names the token family the endpoint is actually styled with', () => {
  for (const kind of [...ENDPOINT_KINDS, 'web', 'admin', 'pad', 'app', '']) {
    assert.equal(defaultStylePreset(kind) === 'mobile_consumer', tokenFamilyForKind(kind) === 'mobile', kind);
  }
});
