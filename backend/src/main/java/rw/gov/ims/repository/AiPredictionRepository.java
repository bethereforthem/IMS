package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import rw.gov.ims.domain.AiPrediction;

import java.util.List;
import java.util.UUID;

public interface AiPredictionRepository extends JpaRepository<AiPrediction, UUID> {

    List<AiPrediction> findByRunIdOrderByRankAsc(UUID runId);
}
