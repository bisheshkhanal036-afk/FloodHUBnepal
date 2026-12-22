import CreditsSection from './CreditsSection'
import Modal from './Modal'

export default function AboutModal({ onClose }) {
  return (
    <Modal title="About this project" label="About this tool" onClose={onClose}>
      <CreditsSection variant="modal" />
    </Modal>
  )
}
