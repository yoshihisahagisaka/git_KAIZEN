FROM gcr.io/cloud-sql-connectors/cloud-sql-proxy@sha256:66c84ac0dbbe2bb75fd0c7fcd28af52c0de2eadf7ae94fa37e9e7f17d75d6098 AS proxy
FROM docker.io/library/postgres@sha256:e80acae3f1109e8e4533618b594918936f2858c63afc7204c4773148a673add8
COPY --from=proxy /cloud-sql-proxy /cloud-sql-proxy
COPY scripts/cloud-sql-role-probe.sql /probe/cloud-sql-role-probe.sql
COPY scripts/cloud-sql-role-probe-runner.sh /probe/run.sh
RUN apk upgrade --no-cache \
  && rm -f /usr/local/bin/gosu \
  && chmod 0555 /cloud-sql-proxy /probe/run.sh \
  && chmod 0444 /probe/cloud-sql-role-probe.sql \
  && chown -R 65532:65532 /probe
USER 65532:65532
ENTRYPOINT ["/probe/run.sh"]
