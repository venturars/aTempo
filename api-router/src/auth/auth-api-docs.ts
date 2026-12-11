// Textos de OpenAPI de las rutas de autenticación, para los decoradores del controller.

export const registerOperation = {
  summary:
    'Crea un usuario Auth0 y devuelve tokens, o abre la sesión con cookies HttpOnly en la web',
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
