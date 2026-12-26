FROM scratch
COPY dispatch /dispatch
COPY web /dispatcher
ENV STATIC_DIR=/dispatcher
ENV GOMEMLIMIT=320MiB
USER 65532:65532
EXPOSE 8090
ENTRYPOINT ["/dispatch"]
