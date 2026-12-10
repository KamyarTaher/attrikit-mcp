# Run the published npm release over stdio as the unprivileged node user.
FROM node:22-slim
RUN npm install --global --ignore-scripts @attrkit/mcp@2.3.0 && npm cache clean --force
USER node
ENTRYPOINT ["attrkit-mcp"]
