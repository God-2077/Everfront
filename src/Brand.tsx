import { ArrowUpRight, Github } from 'lucide-react'

export function RepositoryLink() {
  return (
    <a
      className="repo-link"
      href="https://github.com/God-2077/everfront"
      target="_blank"
      rel="noopener noreferrer"
    >
      <Github size={16} aria-hidden="true" />
      Everfront · GitHub
      <ArrowUpRight size={14} aria-hidden="true" />
    </a>
  )
}
export function Brand() {
  return (
    <div className="brand">
      <img src="./mark.svg" alt="" />
      <b>EVERFRONT</b>
    </div>
  )
}
