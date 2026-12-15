/**
 * Contrato para saber si el almacén de objetos responde. Lo elige
 * src/create-app.ts. Si el almacén no responde, la función lanza.
 */
export type StorageCheck = () => Promise<void>
