ARG RUYI_HOSTED_IMAGE
FROM ${RUYI_HOSTED_IMAGE}
USER root
RUN install -d -m 0755 /etc/ruyi
COPY --chmod=0444 rds-ca.pem /etc/ruyi/rds-ca.pem
USER node
