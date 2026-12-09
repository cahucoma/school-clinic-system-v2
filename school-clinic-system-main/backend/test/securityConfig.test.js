const test = require('node:test');
const assert = require('node:assert/strict');
const {
    validateDatabaseEnvironment,
    validateRuntimeEnvironment,
} = require('../config/security');

const validDatabaseEnvironment = {
    DB_HOST: 'db.example.invalid',
    DB_USER: 'clinic_app',
    DB_PASSWORD: 'test-only-password',
    DB_NAME: 'schoolclinic_test',
};

test('database configuration fails closed when credentials are missing', () => {
    assert.throws(
        () => validateDatabaseEnvironment({ ...validDatabaseEnvironment, DB_PASSWORD: '' }),
        /DB_PASSWORD/
    );
    assert.doesNotThrow(() => validateDatabaseEnvironment(validDatabaseEnvironment));
});

test('blank proxy-hop configuration is treated as unset in local environments', () => {
    const localEnvironment = {
        ...validDatabaseEnvironment,
        NODE_ENV: 'development',
        JWT_SECRET: 'test-only-secret-with-at-least-32-bytes',
        DEFAULT_ADMIN_EMAIL: 'admin@example.invalid',
        TRUST_PROXY_HOPS: '',
    };

    assert.doesNotThrow(() => validateRuntimeEnvironment(localEnvironment));
    assert.doesNotThrow(() => validateRuntimeEnvironment({
        ...localEnvironment,
        TRUST_PROXY_HOPS: '   ',
    }));
    assert.throws(
        () => validateRuntimeEnvironment({ ...localEnvironment, TRUST_PROXY_HOPS: 'true' }),
        /TRUST_PROXY_HOPS/
    );
});

test('production configuration requires verified DB TLS and HTTPS origins', () => {
    const productionEnvironment = {
        ...validDatabaseEnvironment,
        NODE_ENV: 'production',
        JWT_SECRET: 'test-only-secret-with-at-least-32-bytes',
        DEFAULT_ADMIN_EMAIL: 'admin@example.invalid',
        DB_SSL_CA: 'test-ca.pem',
        CORS_ORIGINS: 'https://clinic.example.invalid',
    };

    assert.doesNotThrow(() => validateRuntimeEnvironment(productionEnvironment));
    assert.throws(
        () => validateRuntimeEnvironment({ ...productionEnvironment, DB_SSL_CA: '' }),
        /DB_SSL_CA/
    );
    assert.throws(
        () => validateRuntimeEnvironment({ ...productionEnvironment, CORS_ORIGINS: 'http://clinic.example.invalid' }),
        /HTTPS origins/
    );
    assert.throws(
        () => validateRuntimeEnvironment({ ...productionEnvironment, CORS_ORIGINS: 'https://clinic.example.invalid/path' }),
        /HTTPS origins/
    );
});
