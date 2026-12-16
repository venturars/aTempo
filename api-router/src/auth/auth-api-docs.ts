// Textos de OpenAPI de las rutas de autenticación, para los decoradores del controller.

export const registerOperation = {
  summary:
    'Crea un usuario Auth0 y devuelve tokens, o abre la sesión con cookies HttpOnly en la web',
}

export const registerIdempotencyHeader = {
  name: 'Idempotency-Key',
  required: false,
  description: 'UUID v4 para reintentar la misma alta web durante 30 minutos.',
  schema: { type: 'string', format: 'uuid' },
}

export const registerBadRequestResponse = {
  status: 400,
  description:
    '`VALIDATION_FAILED` indica datos no válidos y puede identificar campos en `details[].field`. ' +
    '`VALIDATION` indica una solicitud no válida. ' +
    '`SIGNUP_WEAK_PASSWORD` indica una infracción confirmada de la política de contraseña. ' +
    '`INVALID_SIGNUP` indica un rechazo genérico del alta.',
}

export const registerConflictResponse = {
  status: 409,
  description:
    '`USER_EXISTS` indica que el proveedor comunicó explícitamente que la cuenta existe.',
}

export const registerUnavailableResponse = {
  status: 503,
  description:
    'El proveedor de identidad o el servicio de directorio no está disponible. ' +
    'Códigos posibles `AUTH_PROVIDER_NOT_CONFIGURED`, `AUTH_PROVIDER_UNAVAILABLE`, ' +
    '`AUTH_PROVIDER_INVALID_RESPONSE`, `POSTGRES_API_UNAVAILABLE` y ' +
    '`SIGNUP_RETRY_UNAVAILABLE` si el intento sigue en curso o no hay espacio para iniciarlo.',
}

export const loginOperation = {
  summary:
    'Intercambia credenciales por tokens Auth0 o por cookies HttpOnly en la web',
}

export const logoutOperation = {
  summary: 'Revoca el refresh token (cuerpo Electron o cookie web)',
}

export const refreshOperation = {
  summary: 'Renueva el Access Token con el Refresh Token o la cookie web',
}

export const meOperation = {
  summary: 'Comprueba el Access Token Bearer o la cookie web',
}

export const authorizationHeader = {
  name: 'Authorization',
  description: 'Bearer <accessToken>',
  required: false,
}

export const auth0UnavailableResponse = {
  status: 503,
  description: 'Auth0 no está configurado o no responde',
}
