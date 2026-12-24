import CreditsSection from './CreditsSection'
import Feedback from './Feedback'
import Modal from './Modal'

export default function AboutModal({ onClose }) {
  return (
    <Modal title="About this project" label="About this tool" onClose={onClose}>
      <Feedback />
      <CreditsSection variant="modal" />
    </Modal>
  )
}
