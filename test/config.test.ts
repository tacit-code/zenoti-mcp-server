import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  test('returns readable error when API key missing', () => {
    const result = loadConfig({});
    assert.equal(typeof result, 'string');
    assert.match(result as string, /ZENOTI_API_KEY/);
  });

  test('defaults apiUrl and accepts legacy ZENOTI_BASE_URL', () => {
    const defaulted = loadConfig({ ZENOTI_API_KEY: 'k' });
    assert.deepEqual(defaulted, {
      apiKey: 'k',
      apiUrl: 'https://api.zenoti.com',
      defaultCenterId: undefined,
    });

    const legacy = loadConfig({
      ZENOTI_API_KEY: 'k',
      ZENOTI_BASE_URL: 'https://api.zenoti.com/v1',
    });
    assert.equal((legacy as { apiUrl: string }).apiUrl, 'https://api.zenoti.com/v1');
  });

  test('prefers ZENOTI_API_URL over legacy and trims values', () => {
    const config = loadConfig({
      ZENOTI_API_KEY: ' k ',
      ZENOTI_API_URL: ' https://api.zenoti.com ',
      ZENOTI_BASE_URL: 'https://legacy.example.com',
      ZENOTI_CENTER_ID: ' c1 ',
    });
    assert.deepEqual(config, {
      apiKey: 'k',
      apiUrl: 'https://api.zenoti.com',
      defaultCenterId: 'c1',
    });
  });
});
