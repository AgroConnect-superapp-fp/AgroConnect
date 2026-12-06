-- E4: índices por vencimiento para la purga de tokens.
--
-- Los tres tipos de token (refresh, recuperación de contraseña y verificación
-- de correo) se vencen pero nunca se borraban, y ninguna consulta de limpieza
-- podía localizarlos sin recorrer la tabla completa. La purga por lotes
-- (`npm run purge:tokens`) recorre cada tabla en orden de `expira_en`; este
-- índice hace que cada lote sea una lectura de rango en lugar de un barrido.
--
-- Solo agrega índices: no toca filas ni cambia restricciones, así que no puede
-- fallar con datos existentes. El bloqueo de escritura dura lo que tarda en
-- construirse el índice (tablas de miles de filas: milisegundos). Se usa
-- IF NOT EXISTS para poder reintentar la migración tras un fallo parcial.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "refresh_tokens_expira_en_idx" ON "refresh_tokens"("expira_en");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "password_reset_tokens_expira_en_idx" ON "password_reset_tokens"("expira_en");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "email_verification_tokens_expira_en_idx" ON "email_verification_tokens"("expira_en");
