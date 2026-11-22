import { categorias, categoriaSchema, canal } from './schemas';
import { categoryAliases, categoryCode } from './categories';

describe('Categorías del dataset y del modelo', () => {
  const pairs = [
    ['entertainment', 'entretenimiento', 'otro'],
    ['food_dining', 'alimentación y restaurantes', 'otro'],
    ['gas_transport', 'gasolina y transporte', 'otro'],
    ['grocery_net', 'compras de supermercado en línea', 'en_linea'],
    ['grocery_pos', 'compras en supermercado', 'punto_de_venta'],
    ['health_fitness', 'salud y bienestar', 'otro'],
    ['home', 'hogar', 'otro'],
    ['kids_pets', 'niños y mascotas', 'otro'],
    ['misc_net', 'compras diversas en línea', 'en_linea'],
    ['misc_pos', 'compras diversas en establecimientos', 'punto_de_venta'],
    ['personal_care', 'cuidado personal', 'otro'],
    ['shopping_net', 'compras en línea', 'en_linea'],
    ['shopping_pos', 'compras en establecimientos', 'punto_de_venta'],
    ['travel', 'viajes', 'otro'],
  ];
  it('el catálogo contiene exactamente las 14 etiquetas españolas', () => {
    expect([...categorias].sort()).toEqual(
      pairs.map(([, label]) => label).sort(),
    );
  });
  it.each(pairs)(
    '%s equivale a %s y mantiene el canal %s',
    (code, label, channel) => {
      for (const value of [code, label]) {
        expect(categoriaSchema.parse(value)).toBe(label);
        expect(canal(value)).toBe(channel);
        expect(categoryAliases(value)).toEqual([label, code]);
        // Historical merchant hashes must remain stable after normalizing labels.
        expect(categoryCode(value)).toBe(code);
      }
    },
  );
  it.each(['inventada', 'shopping', '', '__proto__', 'constructor', null, 1])(
    'rechaza categorías ajenas al modelo: %s',
    (value) => expect(categoriaSchema.safeParse(value).success).toBe(false),
  );
});
