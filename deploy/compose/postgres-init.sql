-- One role and one schema per service: each service can only see its own tables.
-- Local development only; Kubernetes runs the same steps from the Helm chart
-- (deploy/helm/episodic/templates/postgres.yaml). Keep the two in step.
-- The services' migration test runs this file, then migrates as the service's own role.
DO $$
DECLARE svc text;
BEGIN
  FOREACH svc IN ARRAY ARRAY['identity', 'catalog', 'journal', 'discussion', 'insight'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = svc) THEN
      EXECUTE format('CREATE ROLE %I LOGIN PASSWORD %L', svc, svc || '_dev');
    END IF;
    EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I AUTHORIZATION %I', svc, svc);
    -- Migrations run CREATE SCHEMA IF NOT EXISTS, which needs CREATE on the database even when
    -- the schema exists. It lets a role add schemas, not read another service's.
    EXECUTE format('GRANT CREATE ON DATABASE %I TO %I', current_database(), svc);
    EXECUTE format('ALTER ROLE %I SET search_path = %I, public', svc, svc);
    EXECUTE format('REVOKE ALL ON SCHEMA public FROM %I', svc);
  END LOOP;
END $$;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
