import assert from 'node:assert/strict';
import { it } from 'node:test';
import { ENDPOINT_KINDS, endpointFormFactor, tokenFamilyForKind } from '@persim/shared';
import { defaultStylePreset } from '../src/modules/templates/endpoint-style-kits.js';

// Owner decision 2026-12-04: phones (mobile, miniprogram, h5) start from the consumer kit;
// tablets (tablet, car_hmi, pos, iot_screen) and desktops (desktop, dashboard) start from the admin kit.
it('new endpoints start from the style kit of their device form', () => {
  assert.deepEqual(Object.fromEntries(ENDPOINT_KINDS.map(kind => [kind, defaultStylePreset(kind)])), {
    mobile: 'mobile_consumer', desktop: 'enterprise_admin', miniprogram: 'mobile_consumer', h5: 'mobile_consumer', tablet: 'enterprise_admin',
    car_hmi: 'enterprise_admin', pos: 'enterprise_admin', dashboard: 'enterprise_admin', iot_screen: 'enterprise_admin',
  });
});

it('the starting kit names the token family and device form the endpoint is styled with', () => {
  for (const kind of [...ENDPOINT_KINDS, 'web', 'admin', 'pad', 'app', '']) {
    assert.equal(defaultStylePreset(kind) === 'mobile_consumer', tokenFamilyForKind(kind) === 'mobile', kind);
    assert.equal(tokenFamilyForKind(kind) === 'mobile', endpointFormFactor(kind) === 'phone', kind);
  }
});
