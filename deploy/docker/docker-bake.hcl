# Builds every image at once, sharing CI's layer cache:
#   TAG=dev docker buildx bake -f deploy/docker/docker-bake.hcl
variable "TAG" { default = "dev" }
variable "GIT_SHA" { default = "local" }
# Set to 1 in GitHub Actions to read the cache that the CI workflow's image jobs write.
variable "GHA_CACHE" { default = "" }

group "default" { targets = ["service", "web"] }

target "service" {
  name       = svc
  matrix     = { svc = ["gateway", "identity", "catalog", "journal", "discussion", "insight"] }
  context    = "."
  dockerfile = "deploy/docker/Dockerfile.service"
  args       = { SERVICE = svc, VERSION = TAG, GIT_SHA = GIT_SHA }
  tags       = ["episodic/${svc}:${TAG}"]
  output     = ["type=docker"]
  cache-from = GHA_CACHE == "" ? [] : ["type=gha,scope=${svc}"]
}

target "web" {
  context    = "."
  dockerfile = "deploy/docker/Dockerfile.web"
  args       = { VERSION = TAG, GIT_SHA = GIT_SHA }
  tags       = ["episodic/web:${TAG}"]
  output     = ["type=docker"]
  cache-from = GHA_CACHE == "" ? [] : ["type=gha,scope=web"]
}
