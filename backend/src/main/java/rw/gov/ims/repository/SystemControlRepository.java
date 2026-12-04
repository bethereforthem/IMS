package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.SystemControl;

@Repository
public interface SystemControlRepository extends JpaRepository<SystemControl, String> {
}
