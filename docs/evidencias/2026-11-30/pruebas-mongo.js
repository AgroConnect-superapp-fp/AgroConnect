// Pruebas de cierre de H13 sobre una base temporal (no toca agroconnect_nosql).
// La base se crea antes con database/commercial/mongo-init.js cambiando solo el nombre.
db = db.getSiblingDB("agroconnect_nosql_verif");

function intentar(etiqueta, accion, debeFallar) {
  try {
    accion();
    print((debeFallar ? "FALLA " : "OK    ") + etiqueta + (debeFallar ? ": se aceptó" : ""));
  } catch (e) {
    const motivo = e.code === 11000 ? "clave duplicada (E11000)"
      : e.code === 121 ? "no cumple el validador (código 121)"
      : (e.codeName || e.message);
    print((debeFallar ? "OK    " : "FALLA ") + etiqueta + " -> rechazado: " + motivo);
  }
}

// Las colecciones system.* las crea MongoDB para la serie temporal; no se listan.
const colecciones = db.getCollectionInfos().filter((c) => !c.name.startsWith("system."));
print("   colecciones:");
colecciones.forEach((c) => {
  const notas = [];
  if (c.options.validator) notas.push("con validador");
  if (c.options.timeseries) notas.push("serie temporal");
  if (c.options.expireAfterSeconds) notas.push("expira a los " + c.options.expireAfterSeconds / 86400 + " días");
  print("     " + c.name + (notas.length ? " (" + notas.join(", ") + ")" : ""));
});
const esperadas = ["conversaciones", "estadisticas_agregadas", "eventos_sincronizacion",
  "logs_actividad", "mensajes", "notificaciones"];
const faltan = esperadas.filter((n) => !colecciones.some((c) => c.name === n));
print((faltan.length === 0 ? "OK    " : "FALLA ") + "colecciones del diseño creadas: "
  + (esperadas.length - faltan.length) + " de " + esperadas.length
  + (faltan.length ? " (faltan " + faltan.join(", ") + ")" : ""));
print("   índices de mensajes: " + db.mensajes.getIndexes()
  .map((i) => i.name + (i.unique ? " [único]" : "")).join(", "));
const ttl = db.notificaciones.getIndexes().find((i) => i.expireAfterSeconds !== undefined);
print("   índice TTL de notificaciones: " + ttl.name + " sobre " + Object.keys(ttl.key)[0]
  + " (expireAfterSeconds " + ttl.expireAfterSeconds + ")");

print("");
print("-- H13 · Deduplicación de mensajes por conversación");
const uuid = "7d3f0c2e-5b1a-4c3e-9f00-000000000001";
intentar("mensaje nuevo en la conversación 1", () => db.mensajes.insertOne({
  conversacion_id: NumberLong("1"), uuid_local: uuid, contenido: "¿Tiene café pergamino?", fecha: new Date(),
}), false);
intentar("reintento del mismo mensaje (mismo uuid) en la conversación 1", () => db.mensajes.insertOne({
  conversacion_id: NumberLong("1"), uuid_local: uuid, contenido: "¿Tiene café pergamino?", fecha: new Date(),
}), true);
intentar("mismo uuid en otra conversación (2)", () => db.mensajes.insertOne({
  conversacion_id: NumberLong("2"), uuid_local: uuid, contenido: "Buenos días", fecha: new Date(),
}), false);
intentar("mensaje con la fecha escrita como texto", () => db.mensajes.insertOne({
  conversacion_id: NumberLong("3"), uuid_local: "7d3f0c2e-5b1a-4c3e-9f00-000000000002",
  contenido: "Hola", fecha: "2026-11-30",
}), true);
intentar("conversación con los mensajes guardados adentro (arreglo embebido)", () => db.conversaciones.insertOne({
  participantes: [NumberLong("3"), NumberLong("2")], ultimo_mensaje: new Date(),
  mensajes: [{ uuid_local: uuid, contenido: "Hola", fecha: new Date() }],
}), true);
intentar("conversación sin mensajes adentro (solo participantes y fecha)", () => db.conversaciones.insertOne({
  participantes: [NumberLong("3"), NumberLong("2")], ultimo_mensaje: new Date(),
}), false);
const guardados = db.mensajes.countDocuments();
print((guardados === 2 ? "OK    " : "FALLA ") + "mensajes guardados: " + guardados + " (esperado 2)");

print("");
print("-- H13 · Expiración de notificaciones con fecha BSON");
intentar("notificación con fecha_expiracion como texto", () => db.notificaciones.insertOne({
  id_usuario: NumberLong("3"), tipo: "pedido", mensaje: "Prueba", leida: false,
  fecha: new Date(), fecha_expiracion: "2026-11-29",
}), true);
db.notificaciones.insertOne({
  id_usuario: NumberLong("3"), tipo: "pedido", mensaje: "Su pedido PED-0001 fue aceptado", leida: false,
  fecha: new Date(), fecha_expiracion: new Date(Date.now() - 60 * 1000),
});
print("   notificación vencida guardada a las " + new Date().toISOString().substring(11, 19)
  + " UTC; el monitor TTL de MongoDB pasa cada 60 s");
let espera = 0;
while (db.notificaciones.countDocuments() > 0 && espera < 180) {
  sleep(5000);
  espera += 5;
}
const quedan = db.notificaciones.countDocuments();
print((quedan === 0 ? "OK    " : "FALLA ") + "la notificación vencida se borró sola después de unos "
  + espera + " s (quedan " + quedan + ")");
