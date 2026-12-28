# The harness in a container. Make the archives first (docs/install.md), then: docker build -f container/Dockerfile -t harness dist
#   --build-arg ARCHIVE=harness-server-0.1.0-linux-x86_64.tar.gz     which one, if there are several
ARG BASE=ubuntu:24.04
FROM $BASE
RUN apt-get update -q && apt-get install -qy --no-install-recommends ca-certificates bubblewrap tzdata python3 git curl poppler-utils && rm -rf /var/lib/apt/lists/*
ARG ARCHIVE=harness-server-*.tar.gz
COPY SHA256SUMS install.sh $ARCHIVE /tmp/dist/
RUN set -- /tmp/dist/*.tar.gz && [ $# = 1 ] && sh /tmp/dist/install.sh "$1" /opt/harness && rm -r /tmp/dist
RUN userdel -r ubuntu 2>/dev/null; useradd --uid 1000 --create-home me
ENV PATH=/opt/harness/bin:/usr/bin:/bin
USER me
WORKDIR /home/me
# All of the home, because a new harness comes into being beside its place and is then put there in one step.
VOLUME /home/me
HEALTHCHECK --interval=1m --timeout=10s CMD ["harness", "health"]
CMD ["harness", "start"]
