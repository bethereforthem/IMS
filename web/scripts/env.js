// Seed/verify scripts that talked to the Supabase cloud database load this file.
//
// Supabase is decommissioned (2026-12-07): the platform's data must stay on
// servers in Rwanda, so the cloud project was emptied and its keys removed.
// The scripts that depend on this file used the Supabase client and have not
// been ported to the local database. They stop here, on purpose, rather than
// reaching for a cloud service.
//
// To work with data, use the backend API or psql against the local database
// (localhost:5433, ims_db). See backend/.env for the connection settings.
console.error(
  '[scripts] This script used the Supabase cloud database, which has been decommissioned.\n' +
  '          Data lives only in the local PostgreSQL database now (localhost:5433/ims_db).\n' +
  '          Port the script to that database (e.g. with the "pg" package) before running it.')
process.exit(1)
