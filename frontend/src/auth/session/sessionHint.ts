import { devLog } from '../../utils/devLog';

/**
 * Pista de sesión (hallazgo C3 del barrido).
 *
 * El navegador no deja que JavaScript lea la cookie httpOnly, así que el
 * cliente no sabe si hay una sesión que restaurar. Antes se llamaba a
 * `POST /auth/refresh` en cada carga, también para los visitantes anónimos: el
 * servidor respondía 422 y cada visita gastaba el límite de intentos de la IP
 * (grave detrás de la traducción de direcciones de los operadores móviles).
 *
 * La pista es una marca NO sensible: solo dice «este navegador inició sesión».
 * No contiene tokens, identificadores ni datos del usuario. Se escribe al
 * iniciar sesión o renovar con éxito y se borra al cerrar sesión o cuando el
 * servidor rechaza la renovación. Sin pista no se llama a refresh.
 *
 * Si el almacenamiento está bloqueado, la pista vive solo en memoria: la sesión
 * se renueva mientras la pestaña siga abierta, pero no sobrevive a una recarga.
 */
export const SESSION_HINT_KEY = 'agroconnect:session-hint';

const HINT_VALUE = '1';

let memoryHint = false;

function storageOrNull(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (error) {
    // Con las cookies de terceros bloqueadas, leer `localStorage` lanza SecurityError.
    devLog('[sesión] localStorage no está disponible', error);
    return null;
  }
}

export function hasSessionHint(): boolean {
  const storage = storageOrNull();

  if (storage === null) {
    return memoryHint;
  }

  try {
    return storage.getItem(SESSION_HINT_KEY) === HINT_VALUE;
  } catch (error) {
    devLog('[sesión] no se pudo leer la pista de sesión', error);
    return memoryHint;
  }
}

export function markSessionHint(): void {
  const storage = storageOrNull();

  if (storage === null) {
    memoryHint = true;
    return;
  }

  try {
    storage.setItem(SESSION_HINT_KEY, HINT_VALUE);
  } catch (error) {
    devLog('[sesión] no se pudo guardar la pista; queda solo en memoria', error);
    memoryHint = true;
  }
}

export function clearSessionHint(): void {
  memoryHint = false;

  try {
    storageOrNull()?.removeItem(SESSION_HINT_KEY);
  } catch (error) {
    devLog('[sesión] no se pudo borrar la pista de sesión', error);
  }
}
