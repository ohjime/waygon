FROM scratch
COPY --chown=65532:65532 data /data
COPY dispatch /dispatch
COPY web /dispatcher
ENV STATIC_DIR=/dispatcher
ENV GOMEMLIMIT=320MiB
USER 65532:65532
EXPOSE 8090
ENTRYPOINT ["/dispatch"]
