/** Legacy dataset codes remain accepted; new writes use the Spanish model labels. */
const translations: Record<string, string> = {
  entertainment: 'entretenimiento',
  food_dining: 'alimentación y restaurantes',
  gas_transport: 'gasolina y transporte',
  grocery_net: 'compras de supermercado en línea',
  grocery_pos: 'compras en supermercado',
  health_fitness: 'salud y bienestar',
  home: 'hogar',
  kids_pets: 'niños y mascotas',
  misc_net: 'compras diversas en línea',
  misc_pos: 'compras diversas en establecimientos',
  personal_care: 'cuidado personal',
  shopping_net: 'compras en línea',
  shopping_pos: 'compras en establecimientos',
  travel: 'viajes',
};

export function normalizeCategory(value: string): string {
  return Object.hasOwn(translations, value) ? translations[value] : value;
}

export function categoryCode(value: string): string {
  return (
    Object.entries(translations).find(([, label]) => label === value)?.[0] ??
    value
  );
}

/** Match persisted history in either language without rewriting successful predictions. */
export function categoryAliases(value: string): string[] {
  return [...new Set([normalizeCategory(value), categoryCode(value)])];
}
