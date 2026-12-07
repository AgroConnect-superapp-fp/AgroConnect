import {
  COLOMBIA_GEO_BOUNDS,
  isWithinColombiaBounds,
} from '../../../src/shared/domain/colombiaBounds';

/** La caja de Colombia es compartida: la misma que aplican los CHECK de la base. */
describe('colombiaBounds', () => {
  it('conserva los límites del SPEC', () => {
    expect(COLOMBIA_GEO_BOUNDS).toEqual({
      minLat: -4.2,
      maxLat: 13.3,
      minLng: -79,
      maxLng: -66.8,
    });
  });

  it.each([
    ['Salento', 4.6371, -75.5703],
    ['esquina suroccidental', -4.2, -79],
    ['esquina nororiental', 13.3, -66.8],
    ['esquina noroccidental', 13.3, -79],
    ['esquina suroriental', -4.2, -66.8],
  ])('acepta %s (los bordes cuentan como dentro)', (_name, lat, lng) => {
    expect(isWithinColombiaBounds(lat, lng)).toBe(true);
  });

  it.each([
    ['París', 48.85, 2.35],
    ['Buenos Aires', -34.6, -58.4],
    ['polo norte', 90, 0],
    ['apenas al norte', 13.3000001, -70],
    ['apenas al sur', -4.2000001, -70],
    ['apenas al oeste', 4, -79.0000001],
    ['apenas al este', 4, -66.7999999],
    ['latitud y longitud intercambiadas', -75.5703, 4.6371],
  ])('rechaza %s', (_name, lat, lng) => {
    expect(isWithinColombiaBounds(lat, lng)).toBe(false);
  });

  it.each([
    [Number.NaN, -75],
    [4, Number.NaN],
    [Number.POSITIVE_INFINITY, -75],
    [4, Number.NEGATIVE_INFINITY],
  ])('rechaza un valor que no es un número finito (%p, %p)', (lat, lng) => {
    expect(isWithinColombiaBounds(lat, lng)).toBe(false);
  });
});
