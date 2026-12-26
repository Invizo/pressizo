# CI only: builds the three production targets under the :ci names the images job scans, with BuildKit's layer cache
# (type=gha, set on the command line by the workflow). Nothing is pushed.
group "default" {
  targets = ["web", "worker", "migrate"]
}

target "base" {
  context    = "."
  dockerfile = "Dockerfile"
}

target "web" {
  inherits = ["base"]
  target   = "web"
  tags     = ["invizo-studio-web:ci"]
}

target "worker" {
  inherits = ["base"]
  target   = "worker"
  tags     = ["invizo-studio-worker:ci"]
}

target "migrate" {
  inherits = ["base"]
  target   = "migrate"
  tags     = ["invizo-studio-migrate:ci"]
}
