FROM scratch
COPY dispatch /dispatch
COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY web /web
COPY map /map
ENV STATIC_DIR=/web
ENV GOMEMLIMIT=320MiB
USER 65532:65532
EXPOSE 8090
ENTRYPOINT ["/dispatch"]
