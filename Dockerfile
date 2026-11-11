# The image the Docker MCP Catalog builds for @attrkit/mcp. This file is synced with the rest of
# packages/mcp to the public mirror github.com/KamyarTaher/attrikit-mcp, the repository the
# catalog builds from. It installs the npm release instead of building the source, because
# src/index.ts imports @attrkit/shared, a workspace package that exists only in the monorepo.
# The release and the Node major are the version and engines.node of package.json beside this
# file; a test in src/index.test.ts keeps them equal. The server speaks MCP over stdio and reads
# ATTRKIT_API_KEY (required) and ATTRKIT_API_URL (optional) from the environment.
FROM node:22-slim
RUN npm install --global --ignore-scripts @attrkit/mcp@2.1.0 && npm cache clean --force
USER node
ENTRYPOINT ["attrkit-mcp"]
