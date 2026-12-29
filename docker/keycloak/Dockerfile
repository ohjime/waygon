# Bake the realm and login resources into the image for hosts without workspace mounts.
FROM waygon-postgis:16 AS provision
COPY bootstrap.sql /bootstrap.sql
ENTRYPOINT ["psql", "-X", "-v", "ON_ERROR_STOP=1", "-f", "/bootstrap.sql"]

FROM quay.io/keycloak/keycloak:26.8.4
RUN /opt/keycloak/bin/kc.sh build --db=postgres --health-enabled=true --metrics-enabled=true
COPY --chown=1000:0 waygon-realm.json /opt/keycloak/data/import/waygon-realm.json
COPY --chown=1000:0 theme /opt/keycloak/themes/waygon
