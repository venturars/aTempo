// Lista de alumnos de ejemplo que `MockApiModule` registra cuando el mock está activo.
// Sin ella, el roster sale del directorio persistente de la SDK.
export const MOCK_ROSTER = Symbol('MOCK_ROSTER')
export const MOCK_ATTENDANCE_SDK = Symbol('MOCK_ATTENDANCE_SDK')
