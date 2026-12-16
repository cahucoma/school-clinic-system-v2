const fs = require('node:fs');

const DATABASE_ENVIRONMENT_VARIABLES = ['DB_HOST', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];

function missingEnvironmentVariables(environment, variableNames) {
    return variableNames.filter((name) => (
        typeof environment[name] !== 'string' || environment[name].trim().length === 0
    ));
}

function isStrongJwtSecret(secret) {
    return typeof secret === 'string' && Buffer.byteLength(secret, 'utf8') >= 32;
}

function validateDatabaseEnvironment(environment = process.env) {
    const missing = missingEnvironmentVariables(environment, DATABASE_ENVIRONMENT_VARIABLES);
    if (missing.length > 0) {
        throw new Error(`Missing required database environment variables: ${missing.join(', ')}.`);
    }
    if (environment.NODE_ENV === 'production'
        && !environment.DB_SSL_CA && environment.DB_SSL !== 'true') {
        throw new Error('Production database connections require SSL.');
    }
}

function validateRuntimeEnvironment(environment = process.env) {
    validateDatabaseEnvironment(environment);
    if (!isStrongJwtSecret(environment.JWT_SECRET)) {
        throw new Error('JWT_SECRET must be configured with at least 32 bytes of random data.');
    }
    if (missingEnvironmentVariables(environment, ['DEFAULT_ADMIN_EMAIL']).length > 0) {
        throw new Error('DEFAULT_ADMIN_EMAIL must be configured.');
    }
    const trustProxyHops = typeof environment.TRUST_PROXY_HOPS === 'string'
        ? environment.TRUST_PROXY_HOPS.trim()
        : environment.TRUST_PROXY_HOPS;
    if (trustProxyHops !== undefined
        && trustProxyHops !== ''
        && !/^[1-5]$/.test(trustProxyHops)) {
        throw new Error('TRUST_PROXY_HOPS must be an integer from 1 to 5 when configured.');
    }
    if (environment.NODE_ENV === 'production') {
               if (missingEnvironmentVariables(environment, ['CORS_ORIGINS']).length > 0) {
            throw new Error('Production requires CORS_ORIGINS to be configured.');
        }
        const origins = environment.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
        if (origins.length === 0 || origins.some((origin) => {
            try {
                const parsedOrigin = new URL(origin);
                return parsedOrigin.protocol !== 'https:' || parsedOrigin.origin !== origin;
            } catch {
                return true;
            }
        })) {
            throw new Error('Production CORS_ORIGINS must contain only valid HTTPS origins.');
        }
    }
}

function getDatabaseTlsOptions(environment = process.env) {
    if (environment.DB_SSL_CA) {
        return { ssl: { ca: fs.readFileSync(environment.DB_SSL_CA), rejectUnauthorized: true } };
    }
    if (environment.DB_SSL === 'true') {
        return { ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } };
    }
    return {};
}

module.exports = {
    isStrongJwtSecret,
    validateDatabaseEnvironment,
    validateRuntimeEnvironment,
    getDatabaseTlsOptions,
};
