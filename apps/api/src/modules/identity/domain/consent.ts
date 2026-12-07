// 🏛️ DOMAIN LAYER - Constancia de la autorización de tratamiento de datos

/**
 * Versión del texto de autorización de tratamiento de datos (Ley 1581 de 2012)
 * que acepta quien se registra por el formulario.
 *
 * Es solo un identificador: el texto de la política vive en los documentos
 * legales y en el formulario, no aquí. Súbela cuando ese texto cambie para que
 * `users.consentimiento_version` diga qué versión aceptó cada persona.
 */
export const DATA_CONSENT_VERSION = 'v1';

/**
 * Valor de `consentimiento_version` para las cuentas de las que no se sabe qué
 * versión aceptaron: las anteriores al registro de la versión y las creadas fuera
 * del formulario (seed, administradores).
 */
export const CONSENT_VERSION_UNRECORDED = 'v0-sin-registro';
