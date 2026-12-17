import type { GameId } from './types';

// Friendly display names for stock and DLC Call of Duty multiplayer maps.
// Internal codes (mp_*) stay searchable and visible underneath so custom maps
// and server admins always have the exact filename too.
const MAP_NAMES: Record<GameId, Record<string, string>> = {
  cod4: {
    mp_backlot: 'Backlot', mp_bloc: 'Bloc', mp_bog: 'Bog', mp_broadcast: 'Broadcast',
    mp_carentan: 'Chinatown', mp_cargoship: 'Wet Work', mp_citystreets: 'District',
    mp_convoy: 'Ambush', mp_countdown: 'Countdown', mp_crash: 'Crash',
    mp_crash_snow: 'Winter Crash', mp_creek: 'Creek', mp_crossfire: 'Crossfire',
    mp_farm: 'Downpour', mp_killhouse: 'Killhouse', mp_overgrown: 'Overgrown',
    mp_pipeline: 'Pipeline', mp_shipment: 'Shipment', mp_showdown: 'Showdown',
    mp_strike: 'Strike', mp_vacant: 'Vacant',
  },
  waw: {
    mp_airfield: 'Airfield', mp_asylum: 'Asylum', mp_bgate: 'Breach',
    mp_castle: 'Castle', mp_courtyard: 'Courtyard', mp_dome: 'Dome',
    mp_downfall: 'Downfall', mp_drum: 'Battery', mp_hangar: 'Hangar',
    mp_kneedeep: 'Knee Deep', mp_kwai: 'Banzai', mp_makin: 'Makin',
    mp_makin_day: 'Makin Day', mp_nachtfeuer: 'Nightfire', mp_outskirts: 'Outskirts',
    mp_roundhouse: 'Roundhouse', mp_seelow: 'Seelow', mp_shrine: 'Cliffside',
    mp_stalingrad: 'Corrosion', mp_suburban: 'Upheaval', mp_subway: 'Station',
    mp_vodka: 'Revolution', mp_docks: 'Sub Pens',
  },
  mw2: {
    mp_abandon: 'Carnival', mp_afghan: 'Afghan', mp_boneyard: 'Scrapyard',
    mp_brecourt: 'Wasteland', mp_checkpoint: 'Karachi', mp_compact: 'Salvage',
    mp_complex: 'Bailout', mp_crash: 'Crash', mp_derail: 'Derail',
    mp_estate: 'Estate', mp_favela: 'Favela', mp_fuel2: 'Fuel',
    mp_highrise: 'Highrise', mp_invasion: 'Invasion', mp_nightshift: 'Skidrow',
    mp_overgrown: 'Overgrown', mp_quarry: 'Quarry', mp_rundown: 'Rundown',
    mp_rust: 'Rust', mp_storm: 'Storm', mp_strike: 'Strike',
    mp_subbase: 'Sub Base', mp_terminal: 'Terminal', mp_trailerpark: 'Trailer Park',
    mp_underpass: 'Underpass', mp_vacant: 'Vacant', oilrig: 'Oilrig',
    mp_nuked: 'Nuketown', mp_firingrange: 'Firing Range', mp_shipment: 'Shipment',
    mp_killhouse: 'Killhouse', mp_cargoship: 'Wet Work', mp_crossfire: 'Crossfire',
    mp_bloc: 'Bloc', mp_bog_sh: 'Bog', mp_backlot: 'Backlot', mp_pipeline: 'Pipeline',
  },
  bo1: {
    mp_area51: 'Hangar 18', mp_array: 'Array', mp_berlinwall2: 'Berlin Wall',
    mp_cairo: 'Havana', mp_cosmodrome: 'Launch', mp_cracked: 'Cracked',
    mp_crisis: 'Crisis', mp_discovery: 'Discovery', mp_drivein: 'Drive-In',
    mp_duga: 'Grid', mp_firingrange: 'Firing Range', mp_golfcourse: 'Hazard',
    mp_gridlock: 'Convoy', mp_hanoi: 'Hanoi', mp_havoc: 'Jungle',
    mp_hotel: 'Hotel', mp_kowloon: 'Kowloon', mp_mountain: 'Summit',
    mp_nuked: 'Nuketown', mp_outskirts: 'Stockpile', mp_radiation: 'Radiation',
    mp_russianbase: 'WMD', mp_silo: 'Silo', mp_stadium: 'Stadium',
    mp_villa: 'Villa', mp_zoo: 'Zoo',
  },
  mw3: {
    mp_aground_ss: 'Aground', mp_alpha: 'Lockdown', mp_boardwalk: 'Boardwalk',
    mp_bootleg: 'Bootleg', mp_bravo: 'Mission', mp_burn_ss: 'U-Turn',
    mp_carbon: 'Carbon', mp_cement: 'Foundation', mp_courtyard_ss: 'Erosion',
    mp_crosswalk_ss: 'Intersection', mp_dome: 'Dome', mp_exchange: 'Downturn',
    mp_gulch: 'Gulch', mp_hardhat: 'Hardhat', mp_hillside_ss: 'Getaway',
    mp_interchange: 'Interchange', mp_italy: 'Piazza', mp_lambeth: 'Fallen',
    mp_meteora: 'Sanctuary', mp_moab: 'Gulch', mp_mogadishu: 'Bakaara',
    mp_morningwood: 'Black Box', mp_nola: 'Parish', mp_overwatch: 'Overwatch',
    mp_paris: 'Resistance', mp_park: 'Liberation', mp_plaza2: 'Arkaden',
    mp_qadeem: 'Oasis', mp_radar: 'Outpost', mp_restrepo_ss: 'Lookout',
    mp_roughneck: 'Off Shore', mp_seatown: 'Seatown', mp_shipbreaker: 'Decommission',
    mp_six_ss: 'Vortex', mp_terminal_cls: 'Terminal', mp_underground: 'Underground',
    mp_village: 'Village',
  },
  bo2: {
    mp_bridge: 'Detour', mp_carrier: 'Carrier', mp_castaway: 'Cove',
    mp_concert: 'Encore', mp_dig: 'Dig', mp_dockside: 'Cargo',
    mp_downhill: 'Downhill', mp_drone: 'Drone', mp_express: 'Express',
    mp_frostbite: 'Frost', mp_hijacked: 'Hijacked', mp_hydro: 'Hydro',
    mp_la: 'Aftermath', mp_magma: 'Magma', mp_meltdown: 'Meltdown',
    mp_mirage: 'Mirage', mp_nightclub: 'Plaza', mp_nuketown_2020: 'Nuketown 2025',
    mp_overflow: 'Overflow', mp_paintball: 'Rush', mp_pod: 'Pod',
    mp_raid: 'Raid', mp_skate: 'Grind', mp_slums: 'Slums',
    mp_socotra: 'Yemen', mp_studio: 'Studio', mp_takeoff: 'Takeoff',
    mp_turbine: 'Turbine', mp_uplink: 'Uplink', mp_vertigo: 'Vertigo',
    mp_village: 'Standoff',
  },
};

export function gameMapName(name: string, gameId?: GameId): string {
  const lower = name.toLowerCase();
  if (gameId && MAP_NAMES[gameId]?.[lower]) return MAP_NAMES[gameId][lower];
  return name.replace(/^mp_/, '').replaceAll('_', ' ').replace(/\b\w/g, c => c.toUpperCase());
}
