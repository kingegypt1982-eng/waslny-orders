import { describe, expect, it } from 'vitest'
import { VEHICLE_BRANDS, vehicleBrandLabel, vehicleModelLabel } from './vehicle-catalog'

describe('shared vehicle catalog in admin', () => {
  it('exposes every agreed brand from the single shared source', () => {
    expect(VEHICLE_BRANDS).toHaveLength(23)
    expect(VEHICLE_BRANDS.map((brand) => brand.value)).toContain('Piaggio')
    expect(VEHICLE_BRANDS.find((brand) => brand.value === 'Honda')?.models).toEqual(['CG125', 'Wave'])
  })

  it('canonicalizes known values and leaves legacy free text untouched', () => {
    expect(vehicleBrandLabel(' honda ')).toBe('Honda')
    expect(vehicleBrandLabel('هوندا')).toBe('هوندا')
    expect(vehicleModelLabel('Honda', 'cg125')).toBe('CG125')
    expect(vehicleModelLabel('هوندا', 'CB 1100')).toBe('CB 1100')
    expect(vehicleBrandLabel(null)).toBeNull()
  })
})
